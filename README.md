# FutureLab

FutureLab is a planner for financial independence and retirement. You answer a few questions and it projects your money month by month.

What you enter is stored unencrypted in this browser on this device, so save a backup file after changes you would not want to type again. Results are before tax and are not financial or tax advice.

It runs only in your browser and keeps what you enter on your device. There is no account and no server.

Address: <https://futurelab-app.github.io/futurelab/>

You can enter cash and investment accounts, income, spending, savings with an employer match, property and loans. You can save a backup file of your plan and restore it, on this device or another.

Results are before tax. [How FutureLab calculates](docs/FINANCIAL_ENGINE.md) states every rule and what is left out.

## Run it

You need Node 24 (24.15 or later).

```sh
npm ci
npm run dev
```

## Test it

```sh
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium webkit
npm run test:e2e
```

The browser tests run against the built app, so build first.
