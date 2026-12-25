import assert from 'node:assert/strict';
import test from 'node:test';
import { wifiQrPayload } from '../src/lib/note-shape.ts';

test('Wi-Fi QR payload escapes reserved characters', () => {
  assert.equal(wifiQrPayload('A;B', 'p:a,s"s\\1'), 'WIFI:T:WPA;S:A\\;B;P:p\\:a\\,s\\"s\\\\1;;');
  assert.equal(wifiQrPayload('Cafe', ''), 'WIFI:T:nopass;S:Cafe;;');
});
