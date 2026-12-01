export function codexExecRemoteExample(socketPath: string | null, isWindows: boolean): string {
  const address = 'unix://' + (socketPath ?? '');
  const escapedAddress = isWindows
    ? address.replace(/['‘’]/g, '$&$&')
    : address.replace(/'/g, "'\\''");

  return "codex exec --remote '" + escapedAddress + "' '请回复 OK'";
}
