// Short-lived helper. Re-read the local preference and announcement before
// claiming a download and again under the installation lock.
import { homeOf } from './context.js';
import { candidate, claim, recordAttempt } from './automatic.js';
import { update } from './update.js';
try {
    const home = homeOf();
    const target = candidate(home);
    if (target && claim(home, target)) {
        try {
            await update(home, false, target);
        }
        catch (error) {
            recordAttempt(home, target, false);
            throw error;
        }
    }
}
catch {
    // The next normal interaction offers a manual retry on failure.
    process.exitCode = 1;
}
