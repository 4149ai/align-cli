// A reader for TOML, only as far as Align's Codex adapter needs (products/codex.ts): to know
// whether a table can be added at the end of a file, and which tables and keys are there. Align
// never rewrites a TOML file; it appends one marked block, or takes exactly that block out.
/**
 * Reads a TOML file far enough to know where each statement starts, the tables it names and its keys.
 * Anything not understood is reported, not guessed at. It does not judge values, which Codex reads.
 */
export function scanToml(text) {
    let state = 'line';
    let depth = 0;
    let table = '';
    let statement = '';
    const names = [];
    const keys = [];
    const failed = (wrong) => ({ wrong, names, keys });
    const atEnd = () => {
        const line = statement.trim();
        statement = '';
        if (line === '')
            return null;
        const header = /^\[\[?\s*([^\]]+?)\s*\]\]?$/.exec(line);
        if (header) {
            table = header[1].replace(/\s*\.\s*/g, '.').replaceAll('"', '').replaceAll("'", '');
            names.push(table);
            return null;
        }
        const key = /^([A-Za-z0-9_\-."' ]+?)\s*=/.exec(line);
        if (!key)
            return 'a line Align does not understand';
        const name = `${table === '' ? '' : `${table}.`}${key[1].replace(/\s*\.\s*/g, '.').replaceAll('"', '').replaceAll("'", '')}`;
        names.push(name);
        keys.push(name);
        return null;
    };
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        const three = text.slice(i, i + 3);
        if (state === 'comment') {
            if (c === '\n')
                state = 'line';
            else
                continue;
        }
        if (state === 'basic' || state === 'literal') {
            statement += c;
            if (c === '\\' && state === 'basic')
                statement += text[++i] ?? '';
            else if (c === (state === 'basic' ? '"' : "'"))
                state = 'line';
            else if (c === '\n')
                return failed('a string that does not end on its line');
            continue;
        }
        if (state === 'ml-basic' || state === 'ml-literal') {
            if (c === '\\' && state === 'ml-basic') {
                statement += c + (text[++i] ?? '');
                continue;
            }
            if (three === (state === 'ml-basic' ? '"""' : "'''")) {
                statement += three;
                i += 2;
                state = 'line';
            }
            else
                statement += c;
            continue;
        }
        if (three === '"""' || three === "'''") {
            state = three === '"""' ? 'ml-basic' : 'ml-literal';
            statement += three;
            i += 2;
        }
        else if (c === '"' || c === "'") {
            state = c === '"' ? 'basic' : 'literal';
            statement += c;
        }
        else if (c === '#') {
            state = 'comment';
        }
        else if (c === '\n') {
            if (depth === 0) {
                const wrong = atEnd();
                if (wrong)
                    return failed(wrong);
            }
            else
                statement += ' ';
        }
        else {
            if (statement.trim() !== '' && !statement.trimStart().startsWith('['))
                depth += c === '[' || c === '{' ? 1 : c === ']' || c === '}' ? -1 : 0;
            if (depth < 0)
                return failed('brackets that do not match');
            statement += c;
        }
    }
    if (state !== 'line' && state !== 'comment')
        return failed('a string that does not end');
    if (depth !== 0)
        return failed('brackets that do not end');
    const wrong = atEnd();
    return wrong ? failed(wrong) : { wrong: null, names, keys };
}
