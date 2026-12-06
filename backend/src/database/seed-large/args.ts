// Command line of `npm run seed:large -- --yes [--scale 2] [--today 2026-12-06]`.

export interface Args {
  yes: boolean;
  scale: number;
  today: string | null;
}

export function parseArgs(argv: readonly string[]): Args {
  const args: Args = { yes: false, scale: 1, today: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--yes') args.yes = true;
    else if (arg === '--scale' || arg.startsWith('--scale=')) {
      const value =
        arg === '--scale' ? argv[++i] : arg.slice('--scale='.length);
      const scale = Number(value);
      if (!/^\d+$/.test(value ?? '') || scale < 1 || scale > 50)
        throw new Error('--scale must be a whole number from 1 to 50.');
      args.scale = scale;
    } else if (arg === '--today' || arg.startsWith('--today=')) {
      const value =
        arg === '--today' ? argv[++i] : arg.slice('--today='.length);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ||
        Number.isNaN(Date.parse(value))
      )
        throw new Error('--today must be a date like 2026-12-06.');
      args.today = value;
    } else
      throw new Error(
        `Unknown option "${arg}". Use --yes, --scale <n>, --today <date>.`,
      );
  }
  return args;
}

// "mongodb+srv://user:pass@host/mydb?x=1" -> "mydb". Only the name is ever printed, never the URI.
export function databaseNameOf(uri: string): string {
  try {
    const name = decodeURIComponent(new URL(uri).pathname.replace(/^\//, ''));
    return name || 'test';
  } catch {
    return '(unknown)';
  }
}
