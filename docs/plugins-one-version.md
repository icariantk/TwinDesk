# One TwinDesk: the plan for the plugin system

How this fork's plugin system and upstream's become one, in small steps. It says what was done, what is missing, what to
do next and in which order. Checked against the code on 2026-12-29: ours at 3.6.5-fork.1 (`f5b44a7b`), upstream's `main`
at `b1f905b6`.

**To go on from here:** read [Where we are](#where-we-are), take the first step not done in [The steps](#the-steps), follow
[The rules](#the-rules), and update the status and the [log](#log) in the same change.

## Where we are

Upstream's plugin system came from an early version of ours (#497), so the format and the messages between computers are
the same.

| | Today |
|---|---|
| Upstream's 17 store plugins on ours | all accepted, on Mac, Windows and Linux |
| Our 41 bundled plugins on upstream (38 since step A, part 1) | 38 refused; Activity, Agent and Debug pass the manifest check, which doesn't mean they work |
| Permissions | upstream 21; ours has those and 16 more (`page` and `remote` are also in our list, upstream covers them its own way) |
| Host | `shared/plugin-host.js`: 2,312 lines here, 646 there |
| All that differs from v3.6.5 | 904 files, +71,268 −25,021 |

**What our 41 plugins are**

| Kind | How many | Which | What it means |
|---|---|---|---|
| Only a switch (12 to 27 lines; the feature stays in the app) | 14 | apps, audio, clipboard, debug, files, full-kvm, phone-screen, phone-unlock, proximity-lock, receive-screen, remote, share-screen, unlocker, web | Upstream's Modules switch 12 of them already (not proximity-lock and unlocker). Nothing to send |
| A built-in feature moved into a plugin | 24 | activity, airplay, calls, camera, deck, dev-widgets, drop, iossign, messages, mount, notifications, obs, pad-share, phone-apps, phone-files, phone-folders, phone-internet, phone-media, photo-backup, photos, power, rezume, spotify, terminal | Only useful to upstream if it wants its features to be plugins |
| New | 3 | agent, computer-use, ping (an example; the store has its own) | Could be store plugins |

## What was done

**Merged upstream, all small (2 to 683 lines):** #576 Linux package, #581 timers of a stopped plugin, #582 the Plugins
window's choices, #583 each computer chooses who may use a plugin, #646 Linux start, #694 `screen`, #714 `input`, #734
files between computers, #773 streams, #912 installing without holding up the mouse.

**In the store:** Neko, Shared notepad, Media Library.

**Closed without merging, all big (9,800 to 40,800 lines):** #463, #493, #497, #498, #504, #511. #497 still became the base
of upstream's system.

**Waiting:** issue #986 and #987, the phones' Library page. At 8,835 lines it breaks our own size rule. If it stalls, offer
it in parts: Android's page that only controls the computers, then playing on the phone, then downloads, then videos, then
the iPhone.

**What the author said**
- 2026-12-13, #493: "First steps would be new additions as plugins and 3rd party plugin system. then already included
  modules would transition into plugins." The first two are done. The third is what this plan needs, and it was said before
  upstream had its own system: ask again.
- 2026-12-23, [discussion 577](https://github.com/InukaAsith/TwinDesk/discussions/577): undecided on Computer use and Agent.
- 2026-12-24, same place: yes to `screen`, and "please bring other plugins too".

## What is missing

### The 16 permissions

**For any plugin (4).** These can be asked for one by one, each with a plugin that needs it.

| Permission | Gives | Used by | Ours is in |
|---|---|---|---|
| `deck` | actions and widgets on the Deck | obs, spotify, dev-widgets | `deck-ext.js` (68 lines) |
| `tray` | items in the tray menu | rezume | `plugin-host.js` |
| `network` | this computer's network addresses | power | `plugin-network.js` (46) |
| `localApi` | answers scripts through the Local API | agent, ping | `plugin-host.js` |

**Only for plugins that come with TwinDesk (12).** A store plugin must never get these. They make sense only with step 5.

| Permission | Gives | Bundled plugins that ask for it |
|---|---|---|
| `app` | what the app itself has: phones, Bluetooth, cables | 30 |
| `electron` | windows and system calls of its own | 16 |
| `settings` | TwinDesk's own settings for its feature | 13 |
| `hooks` | answers the app where it asks | 11 |
| `shell` | programs, and the administrator's password | power, spotify |
| `power` | keep awake, lock, hear about locking | power |
| `pairs` | which devices allow a feature | terminal |
| `windows` | see, move and close windows, open apps | computer-use |
| `accessibility` | read and press the controls of apps | computer-use |
| `plugins` | make and switch on its own plugins | agent |
| `messages` | TwinDesk's own messages (the manifest's `messages`) | drop, pad-share, power |
| `helper` | the native helper's calls (the manifest's `helper`) | spotify |

### In upstream's host, besides permissions

- **Plugins that come with the app.** It runs only installed ones. Without this no built-in feature can become a plugin.
- **Window scripts of such plugins** (ours: `plugin-ui.js`, 71 lines) and **a place where the app and a plugin meet** (ours: `app-hooks.js`, 116 lines).
- **On and off without a restart.** Upstream needs one for Modules and for what a plugin adds to the window.

### In both

- **Translations for added plugins** (#739, asked for by a user who offers to help). Our `ctx.t` translates only bundled ones.

## The steps

Status: `todo`, `asked`, `open` (a pull request is up), `done`, `no` (declined: say why, don't send it again).

Steps 1 to 4 are good for upstream whatever it decides about its own features. Step 5 onwards needs a clear yes.

| # | Step | New permission | Size | Status |
|---|---|---|---|---|
| 0 | #987: wait for the answer, split it if asked | none | big | `open` |
| 1 | Translations for plugins (#739): the language and its direction in `ctx`, a plugin's own `lang/*.json`, English when a text is missing | none | small | `todo` |
| 2 | An issue with this plan in short, asking whether built-in features should become plugins ([draft](#draft-of-the-issue)) | none | text | `todo` |
| 3 | `deck`, with tiles for Media Library as the plugin that needs it | `deck` | small | `todo` |
| 4 | Computer use for the store, made only of what is merged (`screen`, `input`, `computer`, `peer`). First ask in discussion 577 | none | medium | `todo` |
| **5** | **Gate: a yes in the issue of step 2.** Without it, stop here and go on with [our side](#our-side) | | | `todo` |
| 6 | The host runs plugins that come with the app, their window scripts too. Nothing moves yet | none | medium | `todo` |
| 7 | Trial: OBS Studio out of the Deck. The smallest real one: 213 lines, only `deck` and `net` | none | small | `todo` |
| 8 | Spotify, then Coding agents and builds | `helper`, `shell` | small | `todo` |
| 9 | Power: keep awake, lock together, wake (it uses `shell` from step 8 too) | `power`, `network`, `messages` | small | `todo` |
| 10 | Drop, then AirPlay | `electron`, `hooks` | medium | `todo` |
| 11 | Mount: the first phone feature, 194 lines | `app`, `settings` | medium | `todo` |
| 12 | The other phone features, one at a time: phone-folders, phone-files, photo-backup, photos, phone-media, notifications, messages, calls, phone-apps, phone-internet | none | one each | `todo` |
| 13 | camera, pad-share, iossign, activity | none | one each | `todo` |
| 14 | The three hardest: rezume, terminal, then the Deck itself | `tray`, `pairs` | big | `todo` |

`localApi`, `accessibility`, `windows` and `plugins` have no step: they go only when a plugin upstream wants needs them.

**Each step is done when** it's merged upstream, came back here through `main`, and our own version of it is gone or is
only a thin layer over upstream's. Without that last part the two don't get any closer.

### Our side

These need nobody's yes and make every merge smaller. The merge of 3.6.5 had to combine 171 files.

| | Step | Status |
|---|---|---|
| A | Take the 14 switches out: the features go back to upstream's code and its Modules ([how](#taking-the-14-switches-out)). Decided 2026-12-29 | part 1 of 4 done: debug, remote, apps |
| B | No more built-in features moved into plugins here before step 5 is answered | `todo` |
| C | Plugins of ours for everyone use only the 21 shared permissions | `todo` |
| D | At each merge, write the numbers of [Measure](#measure) in the log | `todo` |

### Taking the 14 switches out

Meeting upstream in the middle: what gives only a switch goes, what gives a feature stays. 67 of the app's own files read
these switches today, and most can go back to upstream's text.

1. **Nobody's choice is lost:** at the first start, one of the 12 that was off becomes a module that is off, with its
   feature's switches off, for each pair too.
   proximity-lock and unlocker have no module: one that was off gets its own setting turned off.
2. Out go the 14 folders and their tests, then the parts only they used: `files-gate.js`, `fullkvm-gate.js`,
   `phone-screen-gate.js`, `proximity-gate.js`, `screen-gate.js`, their `Hooks.serve`. `feature-off.js` stays while
   another plugin uses it.
3. Their ids come back to `shared/modules.js` as upstream has them, and their scripts to `modload.js`.
4. What asks about them has to follow: the pair status (`receive-screen`, `share-screen`, `full-kvm`), `plugin-pages.js`,
   the sidebar's animation, and `plugins-off.js`, `plugins-freed.js`.
5. An older version of ours on another computer still has them as plugins, and would say this one lacks them: they're
   still named to it (`plugin.hi`). Try 3.6.5-fork.1 against the new one.
6. In four parts, each tried by itself: debug, remote and apps; then the security ones (proximity-lock, unlocker,
   phone-unlock, full-kvm); then clipboard, audio, files and the screens; then web, which is more than a switch: its state
   and its actions go through the plugin, and AirPlay's card is on its page (`shared/ui-web.js` differs by over 300 lines).
7. `shared/switches-out.js` does 1 and 5 for all of them: add the ids to `OUT`, their switches to `SWITCHES` and `MASTER`.
   It goes too, once no computer runs 3.6.5-fork.1 or older.

What it costs: turning one of them on or off needs a restart again.

### Stays in the fork, unless asked for

The Agent that writes and loads its own plugins, agents asking agents, the device bar, the sidebar's animation, and
moving windows to a hidden screen.

## The rules

1. **One of these pull requests open at a time.** Prepare the next one here meanwhile. Fixes of other things can go in parallel.
2. **Under about 700 lines,** tests included: everything merged so far was. Translations can come on top.
3. **A permission never goes alone:** the plugin that needs it goes with it or is ready in the store.
4. **Cut from upstream's `main`,** never from this branch ([fork.md](fork.md)).
5. **Each one is worth having by itself.** If the next step never comes, nothing is left half done.
6. **Tried on two real computers** first, with upstream's own code on the other one. The pull request says what wasn't tried.
7. **Older versions go on working:** the messages between computers stay as they are.
8. **A "no" is written here,** with the reason.
9. **The person says yes** before anything is posted, pushed or opened upstream.

**Stop and ask the person when** two steps in a row get no answer in two weeks, a step grows past twice its size, or
upstream builds its own version of the same thing. In that case take theirs and drop ours.

## Measure

Run at each merge and note it in the log. All of them should go down.

```sh
U=v3.6.5; F=fork/twindesk-plugins    # the upstream version merged, and ours
git diff --shortstat $U $F
git diff --numstat $U $F -- {linux,mac,windows}/main.js {linux,mac,windows}/mesh/main.js | awk '{a+=$1; d+=$2} END {print "main.js", a, d}'
git show $F:shared/plugin-host.js | wc -l; git show $U:shared/plugin-host.js | wc -l
```

## Draft of the issue

Not posted. For step 2, after #987 has an answer.

> **Should TwinDesk's own features become plugins? A small, step by step way to try it**
>
> In #493 you wrote that new things come first as plugins, and that the included modules would move later. The first part
> is there now, and it works well. Do you still want the second part?
>
> My fork has 24 of TwinDesk's features as plugins, so I know what it takes. What it gives: turning a feature on or off needs
> no restart and frees its memory at once, and each one is in a folder of its own with its tests. What it costs: the app has to give
> its own plugins things a store plugin must never have, such as the phones' connections and TwinDesk's settings.
>
> I'd try it with the smallest one:
> 1. TwinDesk can run plugins that come with it. Nothing moves yet.
> 2. The Deck's OBS Studio tiles become one: about 200 lines, with no special access.
> 3. You look at it, and decide whether another one follows.
>
> Each is a small pull request, and stopping after any of them leaves nothing half done. If you'd rather keep the features
> built in, that's fine too: I'll keep that part in my fork.

## Log

| Date | What happened |
|---|---|
| 2026-12-29 | Plan written. 904 files, +71,268 −25,021; host 2,312 lines against 646; the six `main.js` +2235 −1947. #987 open, no answer yet |
| 2026-12-29 | Decided: the 14 switch-only plugins go (step A) |
| 2026-12-29 | Part 1 of step A: debug, remote and apps are modules again. 897 files, +70972 −24973; the six `main.js` +2069 −1911. 38 plugins left |
