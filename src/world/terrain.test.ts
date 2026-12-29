import test from 'node:test';
import assert from 'node:assert/strict';
import { isRoadNetworkConnected } from './roadNetwork';
import { WATER_LEVEL, createWorldData } from './terrain';
import { GEO } from './worldLayout';

const world = createWorldData(224);

test('road network forms a single 100% connected graph with zero isolated roads', () => {
  assert.equal(isRoadNetworkConnected(world.network), true);
  assert.ok(world.network.segments.length >= 25, 'expected rich multi-district road network');
  assert.ok(world.network.totalLengthMeters > 3500, 'expected large road network length');
});

test('all road points are finite and stay safely above water level', () => {
  for (const seg of world.network.segments) {
    assert.ok(seg.length > 0, `segment ${seg.id} must have positive length`);
    for (const p of seg.points) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
      assert.ok(
        p.y >= WATER_LEVEL + 3.5,
        `segment ${seg.id} dipped too close to water: y=${p.y.toFixed(2)}`,
      );
    }
  }
});

test('world contains real GTA-style elevation diversity: ocean, lake, flat urban plain, wide mountain plateau, and tall peaks', () => {
  const oceanH = world.heightAt(-720, -720);
  const lakeH = world.heightAt(GEO.lakeCenter.x, GEO.lakeCenter.z);
  const plateauH = world.heightAt(GEO.mountainPlateau.x, GEO.mountainPlateau.z);
  const eastPeakH = world.heightAt(GEO.mountainEast.x, GEO.mountainEast.z);
  const westPeakH = world.heightAt(GEO.mountainWest.x, GEO.mountainWest.z);

  assert.ok(oceanH < -10, `expected deep ocean, got ${oceanH}`);
  assert.ok(lakeH < -4, `expected deep inland lake, got ${lakeH}`);
  assert.ok(plateauH >= 67 && plateauH <= 76, `expected elevated flat mountain plateau, got ${plateauH}`);
  const offRoadPlateauH = world.heightAt(GEO.mountainPlateau.x + 30, GEO.mountainPlateau.z + 30);
  assert.ok(
    Math.abs(offRoadPlateauH - GEO.mountainPlateau.elevation) < 1.2,
    `expected buildable plateau ground near ${GEO.mountainPlateau.elevation}m, got ${offRoadPlateauH.toFixed(2)}m`,
  );
  let maxRidge = 0;
  for (let dx = -80; dx <= 80; dx += 40) {
    for (let dz = -80; dz <= 80; dz += 40) {
      maxRidge = Math.max(
        maxRidge,
        world.heightAt(GEO.mountainEast.x + dx, GEO.mountainEast.z + dz),
        world.heightAt(GEO.mountainWest.x + dx, GEO.mountainWest.z + dz),
      );
    }
  }
  assert.ok(maxRidge > 70, `expected tall surrounding peak ridge > 70m, got ${maxRidge.toFixed(1)}m`);

  // Wide Mount Verdia plateau must be flat enough to build a highland village
  const plateauSamples = [
    world.heightAt(-80, -370),
    world.heightAt(40, -370),
    world.heightAt(-80, -315),
    world.heightAt(40, -315),
    world.heightAt(-20, -345),
  ];
  const minP = Math.min(...plateauSamples);
  const maxP = Math.max(...plateauSamples);
  assert.ok(
    maxP - minP < 2.5,
    `mountain plateau should be wide and flat, got delta ${(maxP - minP).toFixed(2)}m`,
  );

  // Urban downtown plain must remain flat enough for clean city plots
  const samples = [
    world.heightAt(-200, 250),
    world.heightAt(-40, 320),
    world.heightAt(120, 390),
    world.heightAt(-110, 370),
  ];
  const minU = Math.min(...samples);
  const maxU = Math.max(...samples);
  assert.ok(
    maxU - minU < 2.5,
    `urban plain should be flat and graded, got delta ${(maxU - minU).toFixed(2)}m`,
  );
});

test('terrain is cleanly graded under non-bridge roads so roads never sink or clip', () => {
  for (const seg of world.network.segments) {
    if (seg.type === 'bridge') continue;
    for (const p of seg.points) {
      const g = world.heightAt(p.x, p.z);
      assert.ok(
        g <= p.y + 0.34,
        `road ${seg.id} buried underground at (${p.x.toFixed(1)}, ${p.z.toFixed(1)}): ground=${g.toFixed(2)}, road=${p.y.toFixed(2)}`,
      );
    }
    const mid = seg.points[Math.floor(seg.points.length / 2)];
    const g = world.heightAt(mid.x, mid.z);
    const diff = Math.abs(g - mid.y);
    assert.ok(
      diff < 6.0,
      `non-bridge road ${seg.id} mismatch at midpoint: ground=${g.toFixed(2)}, road=${mid.y.toFixed(2)}`,
    );
  }
});

test('bridges span cleanly above water over lake/river channel', () => {
  const bridges = world.network.segments.filter((s) => s.type === 'bridge');
  assert.ok(bridges.length >= 2, 'expected eastern harbor bridge and lake narrows bridge');
  for (const b of bridges) {
    const mid = b.points[Math.floor(b.points.length / 2)];
    assert.ok(mid.y >= WATER_LEVEL + 11, `bridge ${b.id} deck should sit high above water`);
  }
});

test('every road segment endpoint matches its shared junction node with zero floating gap', () => {
  for (const seg of world.network.segments) {
    const startNode = world.network.nodeMap.get(seg.from)!;
    const endNode = world.network.nodeMap.get(seg.to)!;
    const first = seg.points[0];
    const last = seg.points[seg.points.length - 1];
    assert.ok(
      Math.hypot(first.x - startNode.x, first.y - startNode.y, first.z - startNode.z) < 0.01,
      `segment ${seg.id} start detached from node ${seg.from}`,
    );
    assert.ok(
      Math.hypot(last.x - endNode.x, last.y - endNode.y, last.z - endNode.z) < 0.01,
      `segment ${seg.id} end detached from node ${seg.to}`,
    );
  }
});
