// Refusals that callers are meant to read: `code` is stable, `details` a plain object.
export const refusal = (code, message, details) => Object.assign(new Error(message), { code, ...(details ? { details } : {}) });
