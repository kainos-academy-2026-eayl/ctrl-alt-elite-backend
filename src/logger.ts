type Level = 'info' | 'warn' | 'error';

function formatLine(
  level: Level,
  msg: string,
  fields: Record<string, unknown>,
): string {
  return JSON.stringify({
    time: new Date().toISOString(),
    level,
    service: 'backend',
    msg,
    ...fields,
  });
}

export function log(
  level: Level,
  msg: string,
  fields: Record<string, unknown> = {},
): void {
  const line = formatLine(level, msg, fields);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/** Request summaries always go to stdout; their severity is in the level field. */
export function logRequest(
  level: Level,
  fields: Record<string, unknown>,
): void {
  console.log(formatLine(level, 'request', fields));
}

export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'Unknown error';
}
