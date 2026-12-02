import type { CodexSessionMonitor } from '../types/codexEvents';

interface AppServerSocket {
  socketPath: string | null;
  socketConfirmed: boolean;
}

export function codexExecRemoteExample(
  server: AppServerSocket | undefined,
  listenerStatus: CodexSessionMonitor['connectionStatus'],
  isWindows: boolean,
): { text: string; copyable: boolean } {
  if (listenerStatus !== 'connected' || !server?.socketConfirmed || !server.socketPath) {
    return { text: "codex exec --remote '<地址>' '<提示词>'", copyable: false };
  }

  const address = 'unix://' + server.socketPath;
  const escapedAddress = isWindows
    ? // PowerShell 把 ' ‘ ’ ‚ ‛ 都视为单引号，需各自重复一次转义。
      address.replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')
    : address.replace(/'/g, "'\\''");

  return {
    text: "codex exec --remote '" + escapedAddress + "' '请回复 OK'",
    copyable: true,
  };
}
