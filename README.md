# companion-surface-evertz-cp1000e

Use an Evertz CP-1000E 16 key router control panel as a surface in [Bitfocus Companion](https://bitfocus.io/companion) 5.1 or later.

The panel's firmware and saved configuration are left alone. The module only sends temporary layouts, which the panel forgets when it loses the connection or power.

Tested on one CP-1000E. Other CP series panels have not been tried.

## Install

1. Download the `.tgz` file from the [latest release](https://github.com/mattlamb99/companion-surface-evertz-cp1000e/releases/latest).
2. In Companion, open **Modules**, choose **Import module package** and pick the file.
3. Open **Surfaces**, choose **Show Settings**, then **Add Surface Integration**, and add **Evertz CP-1000E**.

## Setup

1. Give the computer running Companion an address in the same subnet as the panel.
2. In Companion, open **Surfaces > Remote**, add an **evertz-cp1000e** connection and enter the panel's IP address.
3. Choose whether the keys are one row of 16 or two rows of 8. For one row, the button grid in Companion has to be wide enough for all 16 keys.

The panel only talks to UDP port 2001, so nothing else on the computer can be using that port. Several panels can share it.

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

`npm run package` builds the `.tgz` file. The tests use a simulated panel, so no hardware is needed. To try a build, set the developer modules path in Companion's launcher to the folder containing this one.

Not affiliated with or endorsed by Evertz.
