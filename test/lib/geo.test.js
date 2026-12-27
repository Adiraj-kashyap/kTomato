import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceM } from '../../src/lib/geo.js';

const near = (actual, expected, tolerance) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

test('same point is zero', () => assert.equal(distanceM({ lat: 12.97, lng: 80.22 }, { lat: 12.97, lng: 80.22 }), 0));

test('one degree on the equator is 111.195 km, both ways round', () => {
  near(distanceM({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }), 111195, 1);
  near(distanceM({ lat: 1, lng: 0 }, { lat: 0, lng: 0 }), 111195, 1);
});

test('a degree of longitude halves at 60 degrees north', () =>
  near(distanceM({ lat: 60, lng: 0 }, { lat: 60, lng: 1 }), 55597, 5));

test('crosses the date line the short way', () =>
  near(distanceM({ lat: 0, lng: 179.5 }, { lat: 0, lng: -179.5 }), 111195, 1));

test('opposite points give half the circumference, not NaN', () =>
  near(distanceM({ lat: 3.98, lng: 179.21 }, { lat: -3.98, lng: 179.21 - 180 }), 20015115, 5));
