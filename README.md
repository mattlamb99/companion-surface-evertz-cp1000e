# companion-surface-evertz-cp1000e

Use an Evertz CP-1000E 16 key router control panel as a surface in [Bitfocus Companion](https://bitfocus.io/companion) 5.1 or later.

The panel's firmware and saved configuration are left alone. The module only sends temporary layouts, which the panel forgets when it loses the connection or power.

Tested on one CP-1000E. Other CP series panels have not been tried.

## Setup

1. Give the computer running Companion an address in the same subnet as the panel.
2. In Companion, add a remote surface of type **Evertz CP-1000E** and enter the panel's IP address.

The panel only talks to UDP port 2001, so nothing else on the computer can be using that port. Several panels can share it.

## Install

Build the package with the steps under Development, then use **Import module package** on the Modules page in Companion and choose the `.tgz` file. Add **Evertz CP-1000E** under Surfaces, then follow the setup steps above.

For one row of 16 keys, the button grid in Companion has to be wide enough for all of them.

## What the panel can show

- Two lines of five characters per key, plain ASCII only. Put a line break in the button text to choose where it splits.
- Red, green and mixes of the two. There is no blue, so blue buttons appear yellow-green.
- Three colours at once. With more, the least used become the closest colour already showing. At most seven keys can use the third colour.
- No brightness control.

The panel does not report when a key is released, so every press is a quick tap. Press-and-hold actions will not work.

## Development

```
npm install
npm test
npm run package
```

The tests use a simulated panel, so no hardware is needed. To try a build, set the developer modules path in Companion's launcher to the folder containing this one.

Not affiliated with or endorsed by Evertz.
