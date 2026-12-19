// Where an address points, as its host says: a tracker, a design or a document a team works in, cut
// back to the project, team, file or space it is in. Never one issue, card, comment or badge: a link
// that goes deeper than its project is cut back where the cut is sure from the address alone, and left
// out where it is not. Read from the address only: nothing is fetched.
/**
 * What an address is, where it is a known shape that lets someone in or posts on someone's behalf: an
 * invite (Slack, Discord, Telegram, Notion), a webhook (Slack, Discord), a pre-signed storage link, or
 * one with a user name or password in it. Never kept, and never offered. Judged by host and path shape
 * only, never by a word: a repository called oauth or a page /guides/login is what it says.
 */
export function letsIn(url) {
    if (url.username !== '' || url.password !== '')
        return 'an address with a user name or password in it';
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const path = url.pathname.split('/').filter((each) => each !== '');
    const keys = [...url.searchParams.keys()].map((name) => name.toLowerCase());
    if (host === 'join.slack.com' || path.includes('shared_invite'))
        return 'a Slack invite';
    if (host === 'hooks.slack.com')
        return 'a Slack webhook';
    if (host === 'discord.gg' || ((host === 'discord.com' || host === 'discordapp.com') && path[0] === 'invite'))
        return 'a Discord invite';
    const discord = ['discord.com', 'discordapp.com', 'ptb.discord.com', 'canary.discord.com'].includes(host);
    if (discord && path[0] === 'api' && path.includes('webhooks'))
        return 'a Discord webhook';
    if ((host.endsWith('.webhook.office.com') && path[0] === 'webhookb2') || (host === 'outlook.office.com' && path[0] === 'webhook'))
        return 'a Microsoft Teams webhook';
    if (host === 'hooks.zapier.com')
        return 'a Zapier webhook';
    if (host === 't.me' && (path[0] === 'joinchat' || path[0]?.startsWith('+') === true))
        return 'a Telegram invite';
    if (host === 'api.telegram.org' && path[0]?.startsWith('bot') === true)
        return 'a Telegram bot\'s address';
    if ((host === 'notion.so' || host.endsWith('.notion.site')) && path[0] === 'invite')
        return 'a Notion invite';
    if (host === 'linear.app' && path[0] === 'join')
        return 'a Linear invite';
    if ((host === 'gitlab.com' || host.startsWith('gitlab.')) && ((path[0] === '-' && path[1] === 'invites') || keys.includes('invite_token')))
        return 'a GitLab invite';
    if ((host === 'figma.com' || host.endsWith('.figma.com')) && path[0] === 'team_invite')
        return 'a Figma invite';
    if (host === 'trello.com' && path[0] === 'invite')
        return 'a Trello invite';
    if (host === 'github.com' && keys.includes('invitation_token'))
        return 'a GitHub invite';
    if (keys.some((name) => ['x-amz-signature', 'x-amz-credential', 'x-goog-signature', 'x-goog-credential', 'googleaccessid'].includes(name)) ||
        (host.endsWith('.blob.core.windows.net') && keys.includes('sig')))
        return 'a pre-signed storage link';
    return null;
}
/**
 * The project, file or space `given` is in, with its kind; null where the host says no kind, or the cut
 * back is not sure. `own` is this repository's own remote, owner and name ("owner/name"): only there is
 * one issue cut back to its project's issues, since one issue of another project is not this team's tracker.
 */
export function resourceAt(given, own) {
    let url;
    try {
        url = new URL(given);
    }
    catch {
        return null;
    }
    if (url.protocol !== 'https:' || letsIn(url) !== null)
        return null;
    const host = url.hostname.toLowerCase();
    const is = (domain) => host === domain || host.endsWith(`.${domain}`);
    // An address whose path cannot be read (a % not followed by two hex digits) is not an address.
    const path = [];
    for (const each of url.pathname.split('/').filter((one) => one !== '')) {
        try {
            path.push(decodeURIComponent(each));
        }
        catch {
            return null;
        }
    }
    const at = (kind, ...names) => ({ kind, address: `https://${host}/${names.map(encodeURIComponent).join('/')}` });
    const [a, b, c, d] = path;
    if (host === 'github.com') {
        // A repository's issues: the list itself, or one issue of this repository's own; a project board of an organisation or a user.
        if (a !== undefined && b !== undefined && c === 'issues' && (d === undefined || `${a}/${b}`.toLowerCase() === own?.toLowerCase()))
            return at('tracker', a, b, 'issues');
        if ((a === 'orgs' || a === 'users') && b !== undefined && c === 'projects' && d !== undefined && /^\d+$/.test(d))
            return at('tracker', a, b, c, d);
        return null;
    }
    if (host === 'gitlab.com') {
        const dash = path.indexOf('-');
        const mine = own !== undefined && path.slice(0, dash).join('/').toLowerCase() === own.toLowerCase();
        return dash >= 2 && path[dash + 1] === 'issues' && (path[dash + 2] === undefined || mine) ? at('tracker', ...path.slice(0, dash + 2)) : null;
    }
    if (is('linear.app')) {
        // linear.app/<workspace>/project/<slug>, or /team/<key>; an issue's link names neither surely.
        return a !== undefined && (b === 'project' || b === 'team') && c !== undefined ? at('tracker', a, b, c) : null;
    }
    if (is('atlassian.net')) {
        // A Jira project, as its own address names it; a Confluence space. An issue's key is left out.
        const projects = path.indexOf('projects');
        if (a === 'jira' && projects > 0 && path[projects + 1] !== undefined)
            return at('tracker', ...path.slice(0, projects + 2));
        if (a === 'wiki' && b === 'spaces' && c !== undefined)
            return at('document', 'wiki', 'spaces', c);
        return null;
    }
    if (host === 'trello.com')
        return a === 'b' && b !== undefined ? at('tracker', 'b', b) : null;
    if (host === 'app.asana.com')
        return a === '0' && b !== undefined && /^\d+$/.test(b) ? at('tracker', '0', b) : null;
    if (is('figma.com'))
        return (a === 'file' || a === 'design' || a === 'board') && b !== undefined ? at('design', a, b) : null;
    if (host === 'docs.google.com') {
        return (a === 'document' || a === 'spreadsheets' || a === 'presentation') && b === 'd' && c !== undefined ? at('document', a, 'd', c) : null;
    }
    // A Notion page is itself a document, named by its id at the end: its address without a query or a
    // fragment, which hold comments and views. Notion's own pages (product, pricing) carry no id.
    if (is('notion.so') || is('notion.site'))
        return path.length > 0 && /[0-9a-f]{32}$/i.test(path.at(-1)) ? at('document', ...path) : null;
    return null;
}
