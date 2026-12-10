import { spawnSync } from 'node:child_process';

// Keep Python child output deterministic on systems whose locale uses a
// legacy encoding. -I ignores PYTHON* environment variables, so add -X utf8
// for isolated-mode examples as well.
export function spawnPython(command, args, options = {}) {
  const env = {
    ...(options.env ?? process.env),
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };
  const pythonArgs = args[0] === '-I'
    ? ['-I', '-X', 'utf8', ...args.slice(1)]
    : args;
  return spawnSync(command, pythonArgs, { ...options, env });
}
