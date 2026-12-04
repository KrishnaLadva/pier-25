import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCENE_SLIDES,
  CAMERA_PRESETS,
  ROASTERY_MOODS,
  PAVILION_ZONES,
  clampSlideCursor,
  stepSlideCursor,
  getSceneSlide,
  resolveCameraPreset,
  resolveRoasteryMood,
  resolvePavilionZone,
  dampValue,
  computeExplodeOffset,
  detectSoftwareRendererName,
  resolveSceneStageLayout,
} from './scene-3d-logic.js';

test('SCENE_SLIDES links 4 valid Pier 25 culinary items and wrap-around stepping works cleanly', () => {
  assert.equal(SCENE_SLIDES.length, 4);
  assert.equal(stepSlideCursor(0, 1), 1);
  assert.equal(stepSlideCursor(3, 1), 0);
  assert.equal(stepSlideCursor(0, -1), 3);
  assert.equal(clampSlideCursor(-5, 4), 3);
  assert.equal(getSceneSlide(0).dishId, 'coffee-cappuccino');
  assert.equal(getSceneSlide(1).dishId, 'smoky-paneer-sizzler');
  assert.equal(getSceneSlide(2).dishId, 'coffee-cold-brew');
  assert.equal(getSceneSlide(3).dishId, 'artisan-brioche-burger');
});

test('resolveCameraPreset, resolveRoasteryMood, and resolvePavilionZone fall back safely', () => {
  assert.deepEqual(resolveCameraPreset('detail'), CAMERA_PRESETS.detail);
  assert.deepEqual(resolveCameraPreset('unknown-key'), CAMERA_PRESETS.hero);
  assert.equal(resolveRoasteryMood('twilight').id, 'twilight');
  assert.equal(resolveRoasteryMood('bad').id, ROASTERY_MOODS.morning.id);
  assert.equal(resolvePavilionZone('family').guestsDefault, 6);
  assert.equal(resolvePavilionZone('unknown').id, PAVILION_ZONES.courtyard.id);
});

test('dampValue approaches target monotonically without overshooting', () => {
  let value = 0;
  for (let i = 0; i < 60; i += 1) {
    const next = dampValue(value, 10, 8, 1 / 60);
    assert.ok(next > value && next <= 10);
    value = next;
  }
  assert.ok(value > 9.9);
  assert.equal(dampValue(3, 10, 8, 0), 3);
});

test('computeExplodeOffset clamps normalized slider range and preserves grounding at 0', () => {
  assert.equal(computeExplodeOffset(1.25, 0.8, 0), 1.25);
  assert.equal(computeExplodeOffset(1.25, 0.8, -1), 1.25);
  assert.ok(Math.abs(computeExplodeOffset(1.0, 1.0, 1.0) - 1.65) < 1e-6);
  assert.ok(Math.abs(computeExplodeOffset(1.0, 1.0, 5.0) - 1.65) < 1e-6);
});

test('detectSoftwareRendererName identifies headless/software GL drivers accurately', () => {
  assert.equal(detectSoftwareRendererName('Google SwiftShader'), true);
  assert.equal(detectSoftwareRendererName('llvmpipe (LLVM 15.0.7, 256 bits)'), true);
  assert.equal(detectSoftwareRendererName('ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro)'), false);
});

test('resolveSceneStageLayout adjusts camera FOV for desktop vs compact mobile viewports', () => {
  const desktop = resolveSceneStageLayout(1440, 900);
  const mobile = resolveSceneStageLayout(390, 844);
  assert.equal(desktop.isCompact, false);
  assert.equal(desktop.fov, 38);
  assert.equal(mobile.isCompact, true);
  assert.equal(mobile.fov, 48);
});
