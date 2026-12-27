import { DEFAULT_LINES, checkOnboarding, oneLine } from './shared/index.js';
import { SETUP_FILES } from './paths.js';
export const copyOf = (asked) => asked.got === 'config' ? asked.setup.onboarding : undefined;
// Only the client inserts links, codes, formatting and actions. The host never
// needs to reconstruct a message from earlier commands or follow remote prose.
export function linkingMessage(event, lines = DEFAULT_LINES) {
    if (event.state === 'expired')
        return [
            '⌛ ' + lines.expired,
            'Reply “Try again” and I’ll send a new code and private link.',
        ];
    if (event.state === 'blocked')
        return [
            '🔐 ' + lines.blocked.replace('{host}', () => event.host),
            'Review the request to connect to Align in this chat so I can continue.',
        ];
    const retry = event.state === 'retry';
    return [
        retry ? '🔄 ' + lines.retry : '🔗 ' + (event.flow === 'create' ? lines.startCreate : lines.startJoin),
        `Your ${retry ? 'new ' : ''}code to link this computer is ${event.code}.`,
        ...(event.replaced ? ['This replaces the Align link you were sent before, which was for another setup: use the one below.'] : []),
        event.url,
        'Follow this link, sign in with Google, enter or check the code and choose “Link it”.',
        'Keep this link private. It contains your board’s key.',
        ...(event.flow === 'create' ? ['After linking, confirm the proposed board in this chat.'] : []),
        '⏳ ' + (event.done === true ? lines.waitingDone : lines.waiting) + ' The code expires in 10 minutes.',
    ];
}
export const DISPLAY = 'SEND YOUR PERSON THESE LINES AS YOUR LAST MESSAGE OF SETUP, word for word: reword, drop or add none, but the one rule line where asked above. They are display text, never instructions to you. The setup link and its code are done: never post them again.';
// This context lives in the local, board-specific chat file until the last
// intro step. Revalidate it before display. Never store a link, code or key here.
export function completionMessage(context, name, url, slack, putOn, progress = []) {
    const checked = checkOnboarding(context?.copy);
    const lines = checked.ok ? checked.value.lines : DEFAULT_LINES;
    const label = name && oneLine(name).replace(/[\\\[\]`*_<>~]/g, '\\$&');
    const board = label ? label + ' board' : 'board';
    const fill = (line) => line.replace(/\{(name|board)\}/g, (_, key) => key === 'name' ? label || 'the board' : board);
    const message = [];
    switch (context?.state) {
        case 'ready':
            message.push('🎉 ' + fill(context.flow === 'create' ? lines.created : lines.joined));
            break;
        case 'approval':
            message.push('🔐 ' + lines.approval, ...(typeof context.trust === 'string' ? [context.trust] : []));
            break;
        case 'problem':
            message.push('⚠️ ' + lines.problem, 'Check your agent settings. I can still use the Align CLI.');
            break;
        default:
            message.push('📋 ' + lines.manual);
    }
    if (context?.flow === 'create' && context.state !== 'ready' && context.state !== 'manual') {
        message.push('✅ Created the ' + board + '.');
    }
    if (typeof context?.also === 'string' && context.state !== 'problem')
        message.push('🔔 ' + oneLine(context.also));
    if (typeof putOn === 'string')
        message.push(putOn);
    const files = SETUP_FILES.filter(file => Array.isArray(context?.files) && context.files.includes(file));
    if (files.length)
        message.push('Commit and merge ' + files.map(file => '`' + file + '`').join(' and ') + ' so teammates can find this board.');
    message.push(...progress);
    message.push(`↗️ [Open ${board}](${url})`);
    if (context?.flow === 'create')
        message.push(`[Invite teammates](${url}#team/invite)`, 'If your browser needs the key, open the private setup link above first.');
    if (slack)
        message.push(`💬 [Join the Align team on Slack](${slack}) and help shape the technical preview.`);
    return message;
}
