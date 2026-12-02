import assert from 'node:assert/strict';
import test from 'node:test';
import { codexExecRemoteExample } from './codexExecRemoteExample.ts';

const syntax = { text: "codex exec --remote '<地址>' '<提示词>'", copyable: false };
const confirmedSocket = { socketPath: '/tmp/Codex Portal/control.sock', socketConfirmed: true };

test('使用监听确认的 socket 生成可复制命令', () => {
  assert.deepEqual(
    codexExecRemoteExample(confirmedSocket, 'connected', false),
    { text: "codex exec --remote 'unix:///tmp/Codex Portal/control.sock' '请回复 OK'", copyable: true },
  );
});

test('探测失败或结果尚未返回时仅展示语法', () => {
  assert.deepEqual(codexExecRemoteExample(undefined, 'unavailable', false), syntax);
  assert.deepEqual(codexExecRemoteExample(undefined, 'connected', false), syntax);
  assert.deepEqual(codexExecRemoteExample(confirmedSocket, 'unavailable', false), syntax);
});

test('监听正在连接时不提供可复制命令', () => {
  assert.deepEqual(codexExecRemoteExample(confirmedSocket, 'connecting', false), syntax);
});

test('监听接通后仍需确认实际 socket 地址', () => {
  assert.deepEqual(
    codexExecRemoteExample({ ...confirmedSocket, socketConfirmed: false }, 'connected', false),
    syntax,
  );
  assert.deepEqual(
    codexExecRemoteExample({ socketPath: null, socketConfirmed: false }, 'connected', false),
    syntax,
  );
});

test('为 Unix shell 转义路径中的单引号', () => {
  assert.equal(
    codexExecRemoteExample(
      { socketPath: "/tmp/O'Neil $project/control.sock", socketConfirmed: true },
      'connected',
      false,
    ).text,
    "codex exec --remote 'unix:///tmp/O'\\''Neil $project/control.sock' '请回复 OK'",
  );
});

test('为 PowerShell 转义路径中的引号', () => {
  assert.equal(
    codexExecRemoteExample(
      { socketPath: "C:\\Users\\O'Neil’s\\control.sock", socketConfirmed: true },
      'connected',
      true,
    ).text,
    "codex exec --remote 'unix://C:\\Users\\O''Neil’’s\\control.sock' '请回复 OK'",
  );
});

test('PowerShell 低位单引号 ‚ ‛ 同样需要转义', () => {
  assert.equal(
    codexExecRemoteExample(
      { socketPath: 'C:\\Codex\u201AHome\\x\u201By.sock', socketConfirmed: true },
      'connected',
      true,
    ).text,
    "codex exec --remote 'unix://C:\\Codex\u201A\u201AHome\\x\u201B\u201By.sock' '请回复 OK'",
  );
});
