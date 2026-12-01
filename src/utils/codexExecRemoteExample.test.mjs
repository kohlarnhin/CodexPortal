import assert from 'node:assert/strict';
import test from 'node:test';
import { codexExecRemoteExample } from './codexExecRemoteExample.ts';

test('uses the detected socket path in the copyable example', () => {
  assert.equal(
    codexExecRemoteExample('/tmp/Codex Portal/control.sock', false),
    "codex exec --remote 'unix:///tmp/Codex Portal/control.sock' '请回复 OK'",
  );
});

test('uses the Codex default socket address when the path is unavailable', () => {
  assert.equal(
    codexExecRemoteExample(null, false),
    "codex exec --remote 'unix://' '请回复 OK'",
  );
});

test('quotes apostrophes in paths pasted into a Unix shell', () => {
  assert.equal(
    codexExecRemoteExample("/tmp/O'Neil $project/control.sock", false),
    "codex exec --remote 'unix:///tmp/O'\\''Neil $project/control.sock' '请回复 OK'",
  );
});

test('quotes Windows paths for PowerShell', () => {
  assert.equal(
    codexExecRemoteExample("C:\\Users\\O'Neil’s\\control.sock", true),
    "codex exec --remote 'unix://C:\\Users\\O''Neil’’s\\control.sock' '请回复 OK'",
  );
});
