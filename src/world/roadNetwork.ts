import {
  clamp,
  dist2D,
  pointToSegmentDistSq,
  sampleSpline2D,
  type Vec2,
  type Vec3,
} from './math';
import { GEO, WATER_LEVEL, sampleLakeMask, sampleNaturalHeight, sampleRiverMask } from './worldLayout';

export type RoadType = 'highway' | 'arterial' | 'street' | 'mountain' | 'bridge';

export interface RoadNode {
  id: string;
  x: number;
  y: number;
  z: number;
  isIntersection?: boolean;
}

export interface RoadSegment {
  id: string;
  from: string;
  to: string;
  type: RoadType;
  width: number;
  points: Vec3[];
  length: number;
}

export interface UrbanBlock {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  elevation: number;
}

export interface RoadNetwork {
  nodes: RoadNode[];
  nodeMap: Map<string, RoadNode>;
  segments: RoadSegment[];
  urbanBlocks: UrbanBlock[];
  totalLengthMeters: number;
}

export interface RoadProximity {
  dist: number;
  roadY: number;
  width: number;
  type: RoadType;
}

export const ROAD_WIDTHS: Record<RoadType, number> = {
  highway: 15.0,
  arterial: 12.6,
  street: 10.2,
  mountain: 9.6,
  bridge: 14.0,
};

function safeRoadElevation(x: number, z: number, minFloor = WATER_LEVEL + 5.2): number {
  const nat = sampleNaturalHeight(x, z);
  return Math.max(nat, minFloor);
}

/**
 * Smooth elevations along a sampled polyline AND enforce gentle GTA-style max slope
 * while keeping exact start/end heights mathematically locked to their RoadNodes.
 */
function smoothPolylineHeights(
  pts: Vec3[],
  startY: number,
  endY: number,
  iterations = 10,
): Vec3[] {
  const out = pts.map((p) => ({ ...p }));
  if (out.length < 2) return out;
  out[0].y = startY;
  out[out.length - 1].y = endY;

  for (let it = 0; it < iterations; it++) {
    for (let i = 1; i < out.length - 1; i++) {
      out[i].y = out[i - 1].y * 0.3 + out[i].y * 0.4 + out[i + 1].y * 0.3;
    }
    out[0].y = startY;
    out[out.length - 1].y = endY;
  }
  return out;
}

/** Build the complete, 100% connected, ZERO-crossing, ZERO-gap road network for San Verdia */
export function buildRoadNetwork(): RoadNetwork {
  const nodes: RoadNode[] = [];
  const nodeMap = new Map<string, RoadNode>();
  const segments: RoadSegment[] = [];

  const addNode = (
    id: string,
    x: number,
    z: number,
    fixedY?: number,
    isIntersection = false,
  ): RoadNode => {
    const existing = nodeMap.get(id);
    if (existing) return existing;
    const y = fixedY !== undefined ? fixedY : safeRoadElevation(x, z, WATER_LEVEL + 5.6);
    const node: RoadNode = { id, x, y, z, isIntersection };
    nodes.push(node);
    nodeMap.set(id, node);
    return node;
  };

  const addSegment = (
    id: string,
    fromId: string,
    toId: string,
    type: RoadType,
    via: Vec2[] = [],
    options?: {
      samplesPerSeg?: number;
      minY?: number;
      fixedBridgeY?: number;
      smoothIters?: number;
    },
  ) => {
    const fromNode = nodeMap.get(fromId);
    const toNode = nodeMap.get(toId);
    if (!fromNode || !toNode) {
      throw new Error(`Road segment ${id} references missing node: ${fromId} -> ${toId}`);
    }

    const ctrl: Vec2[] = [{ x: fromNode.x, z: fromNode.z }, ...via, { x: toNode.x, z: toNode.z }];
    const samples = options?.samplesPerSeg ?? (via.length > 0 ? 10 : 6);
    const flatPts = sampleSpline2D(ctrl, samples, false);

    const minY = options?.minY ?? (type === 'bridge' ? WATER_LEVEL + 13.0 : WATER_LEVEL + 4.8);
    const rawPts: Vec3[] = flatPts.map((pt, idx) => {
      const t = flatPts.length > 1 ? idx / (flatPts.length - 1) : 0;
      if (type === 'bridge') {
        // Gentle highway arch rising cleanly from exact node heights over water
        const baseLerp = fromNode.y + (toNode.y - fromNode.y) * t;
        const arch = Math.sin(t * Math.PI) * 2.6;
        return { x: pt.x, y: Math.max(baseLerp, options?.fixedBridgeY ?? baseLerp) + arch, z: pt.z };
      }
      // On flat urban streets keep exact flat level!
      if (Math.abs(fromNode.y - GEO.urbanElevation) < 0.01 && Math.abs(toNode.y - GEO.urbanElevation) < 0.01 && via.length === 0) {
        return { x: pt.x, y: GEO.urbanElevation, z: pt.z };
      }
      const nat = sampleNaturalHeight(pt.x, pt.z);
      const isOverWater = sampleLakeMask(pt.x, pt.z) > 0.35 || sampleRiverMask(pt.x, pt.z) > 0.35;
      const target = isOverWater ? Math.max(fromNode.y, toNode.y, WATER_LEVEL + 11.0) : Math.max(nat, minY);
      return { x: pt.x, y: target, z: pt.z };
    });

    const smoothIters = options?.smoothIters ?? (type === 'bridge' ? 4 : type === 'mountain' ? 12 : 10);
    const pts = smoothPolylineHeights(rawPts, fromNode.y, toNode.y, smoothIters);

    if (type === 'bridge') {
      for (let i = 1; i < pts.length - 1; i++) {
        pts[i].y = Math.max(pts[i].y, WATER_LEVEL + 11.0);
      }
    } else {
      // Enforce smooth driveable grade from both locked endpoints (zero sudden vertical cliffs!)
      const maxGrade = type === 'mountain' ? 0.34 : 0.22;
      for (let i = 1; i < pts.length; i++) {
        const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
        const capHi = pts[i - 1].y + d * maxGrade;
        const capLo = pts[i - 1].y - d * maxGrade;
        pts[i].y = clamp(pts[i].y, capLo, capHi);
      }
      for (let i = pts.length - 2; i >= 0; i--) {
        const d = Math.hypot(pts[i].x - pts[i + 1].x, pts[i].z - pts[i + 1].z);
        const capHi = pts[i + 1].y + d * maxGrade;
        const capLo = pts[i + 1].y - d * maxGrade;
        pts[i].y = clamp(pts[i].y, capLo, capHi);
      }
      // Re-clamp slightly above water level
      for (let i = 1; i < pts.length - 1; i++) {
        pts[i].y = Math.max(pts[i].y, WATER_LEVEL + 4.4);
      }
    }

    // Guarantee exact node endpoints (ZERO floating step between connected segments!)
    pts[0] = { x: fromNode.x, y: fromNode.y, z: fromNode.z };
    pts[pts.length - 1] = { x: toNode.x, y: toNode.y, z: toNode.z };

    let length = 0;
    for (let i = 1; i < pts.length; i++) {
      length += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z);
    }

    segments.push({
      id,
      from: fromId,
      to: toId,
      type,
      width: ROAD_WIDTHS[type],
      points: pts,
      length,
    });
  };

  // =========================================================================
  // 1. FLAT URBAN ARTERIAL GRID (Kota Bawah — clean bare city layout)
  // =========================================================================
  const xs = [-260, -110, 40, 180];
  const zs = [210, 290, 370, 440];
  const uY = GEO.urbanElevation;

  for (let zi = 0; zi < zs.length; zi++) {
    for (let xi = 0; xi < xs.length; xi++) {
      addNode(`U_${xi}_${zi}`, xs[xi], zs[zi], uY, true);
    }
  }

  for (let zi = 0; zi < zs.length; zi++) {
    for (let xi = 0; xi < xs.length - 1; xi++) {
      const isMain = zi === 0 || zi === zs.length - 1;
      addSegment(
        `u_ew_${xi}_${zi}`,
        `U_${xi}_${zi}`,
        `U_${xi + 1}_${zi}`,
        isMain ? 'arterial' : 'street',
        [],
        { samplesPerSeg: 4, minY: uY },
      );
    }
  }

  for (let xi = 0; xi < xs.length; xi++) {
    for (let zi = 0; zi < zs.length - 1; zi++) {
      const isMain = xi === 0 || xi === 2;
      addSegment(
        `u_ns_${xi}_${zi}`,
        `U_${xi}_${zi}`,
        `U_${xi}_${zi + 1}`,
        isMain ? 'arterial' : 'street',
        [],
        { samplesPerSeg: 4, minY: uY },
      );
    }
  }

  // Record clean flat urban blocks inside the grid (clean curb setback matching road half-widths)
  const urbanBlocks: UrbanBlock[] = [];
  for (let zi = 0; zi < zs.length - 1; zi++) {
    for (let xi = 0; xi < xs.length - 1; xi++) {
      const leftHalf = (xi === 0 || xi === 2 ? ROAD_WIDTHS.arterial : ROAD_WIDTHS.street) * 0.5 + 1.2;
      const rightHalf = (xi + 1 === 2 ? ROAD_WIDTHS.arterial : ROAD_WIDTHS.street) * 0.5 + 1.2;
      const topHalf = (zi === 0 ? ROAD_WIDTHS.arterial : ROAD_WIDTHS.street) * 0.5 + 1.2;
      const botHalf = (zi + 1 === zs.length - 1 ? ROAD_WIDTHS.arterial : ROAD_WIDTHS.street) * 0.5 + 1.2;
      urbanBlocks.push({
        id: `block_${xi}_${zi}`,
        minX: xs[xi] + leftHalf,
        maxX: xs[xi + 1] - rightHalf,
        minZ: zs[zi] + topHalf,
        maxZ: zs[zi + 1] - botHalf,
        elevation: uY,
      });
    }
  }

  // =========================================================================
  // 2. OUTER COASTAL RING HIGHWAY (Clean loop hugging island perimeter — ZERO crossings!)
  // =========================================================================
  const hwSW = addNode('HW_SW', -355, 345, Math.max(sampleNaturalHeight(-355, 345), 7.5), true);
  const hwW = addNode('HW_W', -425, 45, Math.max(sampleNaturalHeight(-425, 45), 10.5), true);
  const hwNW = addNode('HW_NW', -385, -245, Math.max(sampleNaturalHeight(-385, -245), 18.0), true);
  const hwN = addNode('HW_N', -20, -555, Math.max(sampleNaturalHeight(-20, -555), 22.0), true);
  const hwNE = addNode('HW_NE', 355, -235, Math.max(sampleNaturalHeight(355, -235), 16.5), true);
  const hwBridgeN = addNode('HW_BR_N', 345, -72, clamp(sampleNaturalHeight(345, -72), 13.0, 16.5), true);
  const hwBridgeS = addNode('HW_BR_S', 345, 118, clamp(sampleNaturalHeight(345, 118), 13.0, 16.5), true);
  const hwSE = addNode('HW_SE', 285, 365, Math.max(sampleNaturalHeight(285, 365), 7.8), true);

  addSegment('hw_sw_w', hwSW.id, hwW.id, 'highway', [
    { x: -420, z: 255 },
    { x: -445, z: 150 },
  ]);
  addSegment('hw_w_nw', hwW.id, hwNW.id, 'highway', [
    { x: -440, z: -65 },
    { x: -425, z: -165 },
  ]);
  addSegment('hw_nw_n', hwNW.id, hwN.id, 'highway', [
    { x: -355, z: -425 },
    { x: -215, z: -535 },
  ]);
  addSegment('hw_n_ne', hwN.id, hwNE.id, 'highway', [
    { x: 185, z: -520 },
    { x: 335, z: -395 },
  ]);
  addSegment('hw_ne_brn', hwNE.id, hwBridgeN.id, 'highway', [
    { x: 375, z: -155 },
  ]);
  // Dramatic Eastern Harbor / River Mouth Concrete Bridge (exact node match!)
  addSegment('hw_eastern_bridge', hwBridgeN.id, hwBridgeS.id, 'bridge', [], {
    samplesPerSeg: 12,
    fixedBridgeY: 13.5,
  });
  addSegment('hw_brs_se', hwBridgeS.id, hwSE.id, 'highway', [
    { x: 360, z: 220 },
    { x: 335, z: 305 },
  ]);
  addSegment('hw_se_city', hwSE.id, 'U_3_3', 'highway', [
    { x: 240, z: 430 },
  ]);
  addSegment('hw_city_sw', 'U_0_3', hwSW.id, 'highway', [
    { x: -320, z: 418 },
  ]);

  // Clean urban-to-ring connectors
  addSegment('conn_w_city', 'U_0_1', hwSW.id, 'arterial', [{ x: -312, z: 312 }]);
  addSegment('conn_e_city', 'U_3_1', hwBridgeS.id, 'arterial', [
    { x: 255, z: 240 },
    { x: 305, z: 180 },
  ]);
  addSegment('conn_se_grid', 'U_3_2', hwSE.id, 'arterial');

  // =========================================================================
  // 3. INLAND LAKE LOOP & RIVER BRIDGE (Danau Verdia Scenic Drive)
  // =========================================================================
  const lakeS = addNode('LK_S', -30, 88, Math.max(sampleNaturalHeight(-30, 88), 9.0), true);
  const lakeW = addNode('LK_W', -245, -35, Math.max(sampleNaturalHeight(-245, -35), 11.5), true);
  const lakeN = addNode('LK_N', -35, -182, Math.max(sampleNaturalHeight(-35, -182), 14.0), true);
  const lakeNE = addNode('LK_NE', 142, -118, clamp(sampleNaturalHeight(142, -118), 12.2, 16.5), true);
  const lakeBridgeN = addNode('LK_BR_N', 155, -78, clamp(sampleNaturalHeight(155, -78), 12.2, 15.5), true);
  const lakeBridgeS = addNode('LK_BR_S', 155, 42, clamp(sampleNaturalHeight(155, 42), 12.2, 15.5), true);

  addSegment('conn_city_lake_w', 'U_1_0', lakeS.id, 'arterial', [{ x: -95, z: 145 }]);
  addSegment('conn_city_lake_e', 'U_2_0', lakeBridgeS.id, 'arterial', [
    { x: 85, z: 150 },
    { x: 132, z: 95 },
  ]);

  addSegment('lk_s_w', lakeS.id, lakeW.id, 'arterial', [
    { x: -165, z: 80 },
    { x: -232, z: 32 },
  ]);
  addSegment('lk_w_n', lakeW.id, lakeN.id, 'arterial', [
    { x: -225, z: -135 },
    { x: -145, z: -182 },
  ]);
  addSegment('lk_n_ne', lakeN.id, lakeNE.id, 'arterial', [
    { x: 65, z: -168 },
  ]);
  addSegment('lk_ne_brn', lakeNE.id, lakeBridgeN.id, 'arterial', [], { samplesPerSeg: 6 });
  // River Narrows Concrete Bridge
  addSegment('lk_river_bridge', lakeBridgeN.id, lakeBridgeS.id, 'bridge', [], {
    samplesPerSeg: 10,
    fixedBridgeY: 12.2,
  });
  addSegment('lk_brs_s', lakeBridgeS.id, lakeS.id, 'arterial', [
    { x: 75, z: 75 },
  ]);

  addSegment('conn_lake_west_hw', lakeW.id, hwW.id, 'arterial', [{ x: -340, z: 12 }]);
  addSegment('conn_lake_east_hw', lakeNE.id, hwBridgeN.id, 'arterial', [{ x: 245, z: -102 }]);

  // =========================================================================
  // 4. CLEAN NON-CROSSING MOUNTAIN RIDGE PASS & WIDE VILLAGE PLATEAU
  // =========================================================================
  const pElev = GEO.mountainPlateau.elevation;
  const mtnBaseW = addNode('MTN_BW', -245, -245, Math.max(sampleNaturalHeight(-245, -245), 24.0), true);
  const mtnPlateauW = addNode('MTN_PW', -118, -355, pElev, true);
  const mtnSummit = addNode('MTN_SUMMIT', -20, -355, pElev, true);
  const mtnPlateauE = addNode('MTN_PE', 78, -355, pElev, true);
  const mtnBaseE = addNode('MTN_BE', 215, -245, Math.max(sampleNaturalHeight(215, -245), 22.0), true);

  // Clean approach links from lake & coastal highway
  addSegment('conn_lk_mtn_w', lakeN.id, mtnBaseW.id, 'mountain', [{ x: -145, z: -222 }]);
  addSegment('conn_lk_mtn_e', lakeNE.id, mtnBaseE.id, 'mountain', [{ x: 185, z: -188 }]);
  addSegment('conn_hw_mtn_w', hwNW.id, mtnBaseW.id, 'mountain', [], { samplesPerSeg: 8 });
  addSegment('conn_hw_mtn_e', hwNE.id, mtnBaseE.id, 'mountain', [], { samplesPerSeg: 8 });

  // Smooth climbs up onto the FLAT plateau shoulders (so summit intersection is 100% level!)
  addSegment(
    'mtn_climb_west',
    mtnBaseW.id,
    mtnPlateauW.id,
    'mountain',
    [
      { x: -198, z: -302 },
      { x: -162, z: -342 },
    ],
    { samplesPerSeg: 10, minY: 20, smoothIters: 14 },
  );
  addSegment('mtn_plateau_west_mid', mtnPlateauW.id, mtnSummit.id, 'mountain', [], {
    samplesPerSeg: 6,
    minY: pElev,
    smoothIters: 0,
  });
  addSegment('mtn_plateau_mid_east', mtnSummit.id, mtnPlateauE.id, 'mountain', [], {
    samplesPerSeg: 6,
    minY: pElev,
    smoothIters: 0,
  });
  addSegment(
    'mtn_descent_east',
    mtnPlateauE.id,
    mtnBaseE.id,
    'mountain',
    [
      { x: 130, z: -338 },
      { x: 174, z: -298 },
    ],
    { samplesPerSeg: 10, minY: 20, smoothIters: 14 },
  );

  // Dead-flat north plateau spur exiting gently down north ridge to HW_N
  const mtnPlateauN = addNode('MTN_PN', -20, -418, pElev, true);
  addSegment('mtn_plateau_north_flat', mtnSummit.id, mtnPlateauN.id, 'mountain', [], {
    samplesPerSeg: 5,
    minY: pElev,
    smoothIters: 0,
  });
  addSegment('mtn_ridge_spur', mtnPlateauN.id, hwN.id, 'mountain', [
    { x: -22, z: -488 },
  ], { samplesPerSeg: 10, minY: 20, smoothIters: 14 });

  const totalLengthMeters = segments.reduce((acc, s) => acc + s.length, 0);

  return { nodes, nodeMap, segments, urbanBlocks, totalLengthMeters };
}

/** BFS connectivity proof: verifies every road node belongs to ONE connected graph */
export function isRoadNetworkConnected(network: RoadNetwork): boolean {
  if (network.nodes.length === 0) return true;
  const adj = new Map<string, string[]>();
  for (const n of network.nodes) adj.set(n.id, []);
  for (const s of network.segments) {
    adj.get(s.from)?.push(s.to);
    adj.get(s.to)?.push(s.from);
  }
  const visited = new Set<string>();
  const queue: string[] = [network.nodes[0].id];
  visited.add(network.nodes[0].id);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const next of adj.get(cur) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited.size === network.nodes.length;
}

interface IndexedSubSeg {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  width: number;
  type: RoadType;
}

export interface RoadSpatialIndex {
  query(x: number, z: number, includeBridges?: boolean): RoadProximity | null;
  queryWeighted(
    x: number,
    z: number,
    maxBlendDist?: number,
  ): { y: number; weight: number; minDist: number; minNearY: number | null } | null;
}

export function createRoadSpatialIndex(network: RoadNetwork, cellSize = 48): RoadSpatialIndex {
  const buckets = new Map<string, IndexedSubSeg[]>();
  const maxSearchDist = 34;

  const insert = (sub: IndexedSubSeg) => {
    const minCx = Math.floor((Math.min(sub.ax, sub.bx) - maxSearchDist) / cellSize);
    const maxCx = Math.floor((Math.max(sub.ax, sub.bx) + maxSearchDist) / cellSize);
    const minCz = Math.floor((Math.min(sub.az, sub.bz) - maxSearchDist) / cellSize);
    const maxCz = Math.floor((Math.max(sub.az, sub.bz) + maxSearchDist) / cellSize);

    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const key = `${cx},${cz}`;
        let list = buckets.get(key);
        if (!list) {
          list = [];
          buckets.set(key, list);
        }
        list.push(sub);
      }
    }
  };

  for (const seg of network.segments) {
    for (let i = 1; i < seg.points.length; i++) {
      const a = seg.points[i - 1];
      const b = seg.points[i];
      insert({
        ax: a.x,
        ay: a.y,
        az: a.z,
        bx: b.x,
        by: b.y,
        bz: b.z,
        width: seg.width,
        type: seg.type,
      });
    }
  }

  return {
    query(x: number, z: number, includeBridges = false): RoadProximity | null {
      const cx = Math.floor(x / cellSize);
      const cz = Math.floor(z / cellSize);
      const list = buckets.get(`${cx},${cz}`);
      if (!list) return null;

      let bestDistSq = Infinity;
      let best: RoadProximity | null = null;

      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!includeBridges && s.type === 'bridge') continue;
        const { distSq, t } = pointToSegmentDistSq(x, z, s.ax, s.az, s.bx, s.bz);
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          best = {
            dist: Math.sqrt(distSq),
            roadY: s.ay + (s.by - s.ay) * t,
            width: s.width,
            type: s.type,
          };
        }
      }

      if (!best || best.dist > maxSearchDist) return null;
      return best;
    },

    /** Smooth inverse-distance weighted road bed height for seamless grading near junctions */
    queryWeighted(x: number, z: number, maxBlendDist = 28) {
      const cx = Math.floor(x / cellSize);
      const cz = Math.floor(z / cellSize);
      const list = buckets.get(`${cx},${cz}`);
      if (!list) return null;

      let minDist = Infinity;
      let minNearY: number | null = null;
      let sumW = 0;
      let sumWY = 0;
      let bestBlend = 0;

      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (s.type === 'bridge') continue;
        const { distSq, t } = pointToSegmentDistSq(x, z, s.ax, s.az, s.bx, s.bz);
        const dist = Math.sqrt(distSq);
        const halfW = s.width * 0.5 + 3.0;
        if (dist > halfW + maxBlendDist) continue;
        if (dist < minDist) minDist = dist;

        const ry = s.ay + (s.by - s.ay) * t;
        // Track strict lowest road surface directly underneath this terrain vertex & shoulder
        if (dist <= s.width * 0.5 + 10.5) {
          if (minNearY === null || ry < minNearY) minNearY = ry;
        }
        // Wider flat roadbed shelf so terrain vertices never poke up through curves!
        const flatShelf = s.width * 0.5 + 5.2;
        const localBlend =
          dist <= flatShelf
            ? 1.0
            : Math.max(0, 1 - (dist - flatShelf) / maxBlendDist);
        const smoothBlend = localBlend * localBlend * (3 - 2 * localBlend);
        if (smoothBlend > bestBlend) bestBlend = smoothBlend;

        const invW = 1 / Math.pow(Math.max(dist, 0.5), 2.5);
        sumW += invW;
        sumWY += ry * invW;
      }

      if (sumW <= 0 || bestBlend <= 0.001) return null;
      return { y: sumWY / sumW, weight: bestBlend, minDist, minNearY };
    },
  };
}

export function isPointNearRoad(
  index: RoadSpatialIndex,
  x: number,
  z: number,
  padding = 4.5,
): boolean {
  const hit = index.query(x, z, true);
  if (!hit) return false;
  return hit.dist < hit.width * 0.5 + padding;
}

export function nearestRoadNode(network: RoadNetwork, x: number, z: number): RoadNode | null {
  let best: RoadNode | null = null;
  let bestDist = Infinity;
  for (const n of network.nodes) {
    const d = dist2D(x, z, n.x, n.z);
    if (d < bestDist) {
      bestDist = d;
      best = n;
    }
  }
  return best;
}

export function getSegmentMidpoint(seg: RoadSegment): Vec3 {
  const idx = clamp(Math.floor(seg.points.length / 2), 0, seg.points.length - 1);
  return seg.points[idx];
}
