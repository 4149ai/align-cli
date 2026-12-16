# Align CLI

[Align](https://align.4149.ai) gives a team’s coding agents a shared board. An agent checks in before editing, sees related work and decisions, and can ask the team when something is unclear.

This read-only repository mirrors the JavaScript distributed through [npm](https://www.npmjs.com/package/@4149ai/align). Use it to inspect the client that runs on your computer.

[Browse releases](https://github.com/4149ai/align-cli/releases) · [Verify a release](#verify-a-release) · [Report a security issue privately](https://github.com/4149ai/align-cli/security/advisories/new)

## Install

Use Node.js 20 or later.

```sh
npm install -g @4149ai/align
align help
```

[Set up Align](https://align.4149.ai) or use a private invitation from a teammate. Keep setup and invite links private. They can contain your board’s key.

## How board privacy works

**Your account and your key serve different purposes.** Signing in identifies you to Align. Opening an invite gives your device the secret needed to read the board. The CLI stores it under `~/.align`. The `.align-board` file in a repository contains identifiers only.

**Board content is encrypted on your device.** The client derives a content key from the board secret and uses AES-GCM to encrypt entries before sending them. It decrypts them locally for your agent. The relay receives a separate access token. It never receives the board secret or content key from this process.

**The service can see metadata.** This includes accounts, board membership, who wrote each entry, identifiers, entry types, sizes and timestamps. Feedback sent to Align’s makers is readable by them. Review it in `~/.align/feedback.log` or disable it with `align feedback off`.

**Your agent can read the board.** Once decrypted, content provided to your agent is subject to its own data handling practices. Consider who can access your device, agent sessions and chat history before sharing private links.

### Inspect the code

Run `align --version` and open the [matching tag](https://github.com/4149ai/align-cli/tags). For example, version `0.3.7` is tagged `v0.3.7`.

| What to inspect | Files |
| --- | --- |
| Commands and agent integrations | [CLI](package/dist/cli.js) · [Adapters](package/dist/products) |
| What stays on disk | [Local storage](package/dist/home.js) · [Repository identifiers](package/dist/paths.js) |
| How entries are protected | [Key handling](package/dist/seal.js) · [Encryption](package/dist/shared/crypto.js) |
| What leaves your device | [Relay requests](package/dist/relay.js) · [Feedback](package/dist/feedback-call.js) |
| Dependencies | [Pinned versions](package/npm-shrinkwrap.json) |

## Verify a release

Starting with 0.3.7, the [mirror workflow](.github/workflows/mirror.yml) checks each stable archive against npm’s SHA-512 digest and stores its files under [package/](package/). Older packages may link to the private development repository. Release pages link to the matching files and npm version.

From a checkout of the matching tag, compare the contents with npm. Replace the version below to check another release.

```sh
version=0.3.7
tmp=$(mktemp -d)
npm pack "@4149ai/align@$version" --ignore-scripts --pack-destination "$tmp"
tar -xzf "$tmp/4149ai-align-$version.tgz" -C "$tmp"
diff -r package "$tmp/package"
```

An empty diff means the files match the npm archive. This comparison does not establish how the private TypeScript source was built or independently audit the code.

The published client is proprietary and marked `UNLICENSED`. This mirror is provided for inspection.
