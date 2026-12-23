import { answer } from './answer.js';
import { boards } from './boards.js';
import { ask } from './ask.js';
import { checkIn } from './check-in.js';
import { checkOut } from './check-out.js';
import { feedback } from './feedback.js';
import { find } from './find.js';
import { map } from './map.js';
import { rule } from './rule.js';
// Both transports use this registry. Adding a public tool requires its implementation here.
const handlers = {
    check_in: checkIn, check_out: checkOut, ask, answer, find, rule, map, boards, feedback,
};
export function handlerFor(name) {
    return Object.hasOwn(handlers, name) ? handlers[name] : undefined;
}
