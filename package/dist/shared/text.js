// How text from entries is written into what an agent reads.
/** One line, with nothing invisible in it, so that an entry cannot pretend to be part of the briefing. */
export const oneLine = (text) => text.replace(/[\s\p{C}]+/gu, ' ').trim();
export const quoted = (text) => `"${oneLine(text).replaceAll('"', "'")}"`;
export const cutTo = (text, max) => (text.length <= max ? text : `${fitTo(text, max - 1).trimEnd()}…`);
const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** The longest start of `text`, in whole characters, at most `max` code units long: never half an emoji, which no reader would take. */
export function fitTo(text, max) {
    if (text.length <= max)
        return text;
    let out = '';
    for (const { segment } of characters.segment(text)) {
        if (out.length + segment.length > max)
            break;
        out += segment;
    }
    return out;
}
/** Text that may have several lines. Each line is marked, so none can pass for a heading. */
export const marked = (text) => text.split(/\r\n|\r|\n/).map(oneLine).filter((line) => line !== '').map((line) => `| ${line}`).join('\n');
function span(minutes) {
    if (minutes < 60)
        return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} days`;
}
const minutesSince = (time, now) => Math.max(0, Math.floor((now.getTime() - Date.parse(time)) / 60_000));
export function ago(time, now) {
    const minutes = minutesSince(time, now);
    return minutes < 1 ? 'just now' : `${span(minutes)} ago`;
}
/** "3 h", for how long something has waited. */
export const howLong = (time, now) => span(minutesSince(time, now));
/** The first few names, and how many more there are. */
export function some(names, most) {
    const shown = names.slice(0, most).map(oneLine).join(', ');
    return names.length > most ? `${shown} and ${names.length - most} more` : shown;
}
