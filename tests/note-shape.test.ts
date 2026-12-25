import assert from 'node:assert/strict';
import test from 'node:test';
import { isLongText, wifiQrPayload } from '../src/lib/note-shape.ts';

test('Wi-Fi QR payload escapes reserved characters', () => {
  assert.equal(wifiQrPayload('A;B', 'p:a,s"s\\1'), 'WIFI:T:WPA;S:A\\;B;P:p\\:a\\,s\\"s\\\\1;;');
  assert.equal(wifiQrPayload('Cafe', ''), 'WIFI:T:nopass;S:Cafe;;');
});

test('text that would be a tall column counts as long, whatever its links point to', () => {
  assert.ok(isLongText('The key box is next to the front door. '.repeat(5)));
  assert.ok(isLongText(Array.from({ length: 9 }, () => 'Milk').join('\n')));
  assert.ok(isLongText('| Day | Cook |\n| --- | --- |'));
  assert.ok(!isLongText('Bring slippers, the floor is freezing'));
  assert.ok(!isLongText(`[Map](https://example.com/${'path/'.repeat(60)})`));
});
