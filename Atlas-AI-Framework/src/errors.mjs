export class AtlasError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'AtlasError';
    this.code = code;
    this.status = status;
  }
}
export const plainObject = value =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function boundedInt(value, fallback, low, high) {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(n) || n < low || n > high)
    throw new Error('Invalid numeric configuration');
  return n;
}
