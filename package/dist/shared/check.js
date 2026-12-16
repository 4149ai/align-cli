// A small hand-written checker for plain objects. No schema library, by design.
export const required = (check) => ({ check, optional: false });
export const optional = (check) => ({ check, optional: true });
export const text = (max) => (value) => {
    if (typeof value !== 'string')
        return 'must be text';
    if (value.length === 0)
        return 'must not be empty';
    if (value.length > max)
        return `must be at most ${max} characters`;
    return null;
};
export const oneOf = (...allowed) => (value) => allowed.includes(value) ? null : `must be one of ${allowed.map(String).join(', ')}`;
export const bool = (value) => (typeof value === 'boolean' ? null : 'must be true or false');
export const count = (value) => Number.isSafeInteger(value) && value >= 0 ? null : 'must be a whole number, 0 or more';
export const list = (item, max) => (value) => {
    if (!Array.isArray(value))
        return 'must be a list';
    if (value.length > max)
        return `must have at most ${max} items`;
    for (const [index, each] of value.entries()) {
        const problem = item(each);
        if (problem)
            return `item ${index} ${problem}`;
    }
    return null;
};
export const nullOr = (check) => (value) => (value === null ? null : check(value));
export const matching = (test, what) => (value) => test(value) ? null : `must be ${what}`;
/** The exact form Date.toISOString() writes. */
export const isoTime = (value) => {
    if (typeof value !== 'string')
        return 'must be an ISO time';
    const time = new Date(value);
    return !Number.isNaN(time.getTime()) && time.toISOString() === value ? null : 'must be an ISO time';
};
/**
 * Checks an object field by field and returns a copy holding only the known fields.
 * `extra: 'refuse'` fails on an unknown field; `extra: 'drop'` leaves it out of the copy.
 */
export function checkObject(shape, value, extra) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return { ok: false, error: 'must be an object' };
    }
    const input = value;
    const fields = shape;
    const output = {};
    for (const [name, field] of Object.entries(fields)) {
        const given = Object.hasOwn(input, name) ? input[name] : undefined;
        if (given === undefined) {
            if (field.optional)
                continue;
            return { ok: false, error: `${name} is missing` };
        }
        const problem = field.check(given);
        if (problem)
            return { ok: false, error: `${name} ${problem}` };
        output[name] = given;
    }
    if (extra === 'refuse') {
        const unknown = Object.keys(input).find((name) => !Object.hasOwn(fields, name));
        if (unknown !== undefined)
            return { ok: false, error: `${unknown} is not a known field` };
    }
    return { ok: true, value: output };
}
