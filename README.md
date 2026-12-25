# Personal Finance App

A self-hosted web app to track accounts, credit cards, debts, budgets and planned purchases. It uses double-entry accounting on a local SQLite database.

**Everything in this repository is invented demo data.** The interface is in Spanish.

![Home screen with demo data](docs/home.png)

## About this project

I wanted one place to see how much money I really have, what I owe and whether I can afford something. I defined the idea, the scope and the rules the app has to follow. The code was written with AI tools.

This is the public, finance-only version of the app I run on my home server.

## What it does

- **Transactions:** income, expenses, transfers, card payments, refunds and adjustments, plus CSV import with duplicate detection.
- **Credit cards and debts:** statement and due dates, installment plans and payment reminders.
- **Budgets:** monthly limits by category, with alerts when spending runs ahead of the month.
- **Planning:** savings goals, trips, planned purchases ("can I afford it?") and a month-by-month simulator.
- **Analytics:** spending by category, subscriptions, trends and a monthly report.
- **Safety:** PIN login hashed with scrypt, lockout after failed attempts, audit log, backups and restore.

![Analytics with demo data](docs/analytics.png)

## Rules the app follows

1. Every transaction is stored as postings that must add up to zero.
2. Money is stored as integer cents, never as decimals.
3. A transfer between my own accounts is not income or an expense.
4. Paying a credit card is not an expense. The purchase already was. Only interest and fees count.
5. A debt that is not confirmed is shown separately and never added to the confirmed total.
6. The app never marks a card as paid by itself.

## Stack

Next.js, React, TypeScript, Tailwind CSS, Recharts, SQLite, Drizzle ORM, Zod, Vitest and Docker.

## Run the demo

You need Node.js 22 or newer.

```bash
npm install
npm run setup
npm run dev:demo
```

Open http://localhost:3001. The demo has its own database (`data/demo.db`) and does not ask for a PIN.

To use it with your own data, run `npm run dev` and open http://localhost:3000. Your data goes to `data/real.db`, which git ignores.

### Docker

```bash
docker build -t personal-finance-app .
docker run -p 3000:3000 -v finance-data:/app/data personal-finance-app
```

## Tests

```bash
npm test
npm run typecheck
```

The tests cover the accounting rules, card calendar, installment plans, CSV import, budgets, simulator, PIN and backups.

## Project layout

| Folder | Contents |
| --- | --- |
| `src/domain` | Calculations with no database or interface code |
| `src/server` | Database schema, services, login and demo data |
| `src/app` | Pages and server actions |
| `src/components` | Shared interface pieces |
| `drizzle` | SQL migration |
| `tests` | Automated tests |
