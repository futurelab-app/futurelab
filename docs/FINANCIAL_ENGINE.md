# How FutureLab calculates

This document states every rule of the FIRELab projection engine, with a small example of each. All amounts and people in the examples are made up.

**Engine version: 1.** A change to any rule here changes results, so it raises the engine version.

Unless an example says otherwise, the plan starts in January 2027 and every rate is zero.

## Time

### Time is counted in whole months from the stored start month

Every date is a year and a month, such as 2027-01. The plan stores the month it starts, and the engine never reads the device clock, so a saved plan gives the same result next year as it does today. Opening balances are the balances on the first day of the start month.

### An interval includes its start month and not its end month

An income or expense posts from its start month up to, but not including, its end month. Monthly income of $1,000 from January 2027 to April 2027 pays three times: January, February and March. An item whose end is at or before its start never posts.

A start or end can be the plan start, the plan end, a chosen month, an age, or retirement.

### No salary is paid in the retirement month

Retirement is the month you reach your retirement age, and it works as an end month like any other. Born in June 1967 and retiring at 60, a $60,000 yearly salary pays $5,000 in each month from January to May 2027 and nothing in June.

Example H8: born in January 1997 and retiring at 60, the salary pays 360 times, the last in December 2056. The plan runs to age 95, which is 780 months.

If retirement is before the plan starts, income that ends at retirement never posts.

### An age begins in the birth month

You are age N from your birth month in the year you turn N. Born in June 1987, an expense that starts at age 40 first posts in June 2027.

### The plan ends before the month you reach the end age

The last month of a plan is the month before your birthday month at the end age. Born in June 1987 with an end age of 41, a plan starting in January 2027 covers 17 months, January 2027 to May 2028. "Until age 41" means up to the month you turn 41.

### Nothing is posted before the plan starts

An item may start before the plan does. Its earlier months are not posted, because the opening balances already reflect them. A custom growth rate still counts from the item's own start: $1,000 a month at 3% a year, starting in January 2026, posts $1,030.00 in January 2027.

## Amounts

### A yearly amount is spread evenly over 12 months

A yearly amount is split by calendar month into whole cents that add up to it exactly. Month j (January is 1) gets the yearly amount times j/12, rounded, less the same for month j - 1.

Example H4: $1,000 a year posts $83.33, $83.34 and $83.33 in January, February and March, and the same pattern in each later quarter.

### Weekly and two-weekly amounts are turned into yearly ones

A weekly amount is multiplied by 52 and a two-weekly amount by 26, and the result is spread like any yearly amount. No month is treated as having an extra payday. A monthly amount posts as it is.

Example H9: $2,000 every two weeks is $52,000 a year, which posts $4,333.33, $4,333.34 and $4,333.33. $100 a week posts $433.33, $433.34 and $433.33.

### A one-time amount is posted whole in its month

A one-time amount has a date and no end. $10,000 dated March 2027 posts $10,000 in March 2027 and nothing in any other month. A date outside the plan posts nothing.

### Amounts that follow inflation or a plan rate are entered in plan-start dollars

An amount can follow inflation, the plan's salary growth or the plan's expense growth. Such an amount is stated as it would be in the start month, even if it begins years later. Its growth is counted from the plan start: the amount times (1 + rate) to the power k/12, where k is the number of months since the plan started.

Example H12: with 2.5% inflation, $1,000 a month that begins 24 months after the plan starts posts $1,050.63 in its first month and $1,052.79 in the next.

Example H11: a one-time $10,000 dated 24 months after the plan starts posts $10,506.25 when it follows 2.5% inflation.

### Custom and unchanging amounts count from their own start

An amount with a custom rate, or one that stays the same, is entered as it is in the month it starts. Its growth is counted from that month.

Example H10: $1,000 a month with a custom 3% rate, starting after the plan does, posts $1,000.00 in its first month, $1,002.47 in its second and $1,030.00 in its thirteenth.

The one-time $10,000 of example H11 posts exactly $10,000.00 when it stays the same or has a custom rate.

All growth rates are total yearly rates, not rates on top of inflation. A growth rate for an amount is read to the nearest ten-thousandth of a percentage point.

## Month order

Each month runs in this order: income, then expenses, then growth and fees. The balances left after that are the month's closing balances.

### Income arrives before spending

Income is paid into the first cash account. It can pay for expenses in the same month: with no savings, $1,000 of income covers $1,000 of spending with no shortfall.

### Growth applies after the month's money has moved

Money moves at the start of the month, and each account then grows on what is left. Money spent in a month earns nothing that month, and money received earns that account's full month.

Example H2: an investment account holds $10,000, spending is $1,000 a month and the return is 1% a month. The growth is $90.00, $80.90 and $71.71, and the closing balances are $9,090.00, $8,170.90 and $7,242.61.

### The fee is taken after growth

The fee is a share of the balance after that month's growth.

Example H6: $10,000 earning 1% a month with a 1.2% yearly fee grows by $100.00, then pays a fee of $10.16, and closes at $10,089.84.

## Returns and fees

### Twelve months of growth make exactly the yearly rate

A yearly return r becomes a monthly return of (1 + r) to the power 1/12, minus 1. It is not r divided by 12.

Example H3: $10,000 at 6% grows by $48.68 in the first month and $51.35 in the twelfth, and closes the year at $10,600.00.

Example H7: $10,000 at -12% a year loses $105.96 in a month and closes at $9,894.04.

### Twelve months of fees take the yearly fee

A yearly fee f becomes a monthly share of 1 - (1 - f) to the power 1/12. A 1.2% fee on $10,000 with no return leaves $9,880.01 after a year. That is a cent over $9,880.00 because each month's fee is rounded.

### A cash account pays no plan-wide fee

The plan's investment fee applies to investment accounts. Any account can have its own return and its own fee, which replace the plan's. A cash account pays a fee only if it has its own.

## Spending and shortfalls

### Cash is spent before investments

An expense is paid from cash accounts first, then from investment accounts. With $500 in cash, $1,000 invested and $600 of spending, cash ends at zero and $900 stays invested.

### Investment accounts are drawn in the order they were created

Example H14: cash holds $500, investment account A $1,000 and investment account B $1,000. Spending $1,800 in one month leaves $0 in cash, $0 in A and $700 in B. Several cash accounts are also drawn in the order they were created.

### Expenses are paid in the order of the list

When the money runs out, expenses earlier in the plan's list are paid first. With $700 of cash and two $500 expenses, the first is paid in full and the second is $300 short.

### A shortfall is recorded and never carried forward

Spending that no account can cover is a shortfall. It is not borrowed, not owed in later months and earns no interest. No account goes below zero.

The projection records every cent of a shortfall. The verdict, chart and table show a month as short only when at least 50 cents is missing, because splitting yearly amounts into months can leave income a cent below spending. Months below that count as zero in the totals shown.

Example H1: $1,000 of cash and $400 of spending a month closes at $600, $200, $0 and $0, with shortfalls of $200 in the third month and $400 in the fourth, $600 in total.

So $400 of spending that cannot be paid in one month takes nothing from $1,000 received in the next.

### Unspent income stays in cash

Income that is not spent stays in the first cash account. Nothing is invested on your behalf. $1,000 of income with no spending leaves $1,000 in cash, while $10,000 invested at 6% grows on its own to $10,048.68.

## Rounding

Money is held as whole cents, rounded half away from zero. Rates are never rounded, apart from the reading of amount growth rates described above.

### Halves round away from zero

Half a cent rounds up for a gain and down for a loss. A return of 6.25% in one month on $2.00 is 12.5 cents, which posts as 13 cents. A loss of the same size posts as -13 cents.

### Each posting is rounded to whole cents

Every income, expense, growth and fee is a posting of whole cents, and later months build on the rounded figure. $1.00 earning 0.4% a month earns less than half a cent each time, so it is still $1.00 after a year. A yearly amount is first split into whole-cent monthly shares, and a share that grows is rounded once more when it is posted.

### An exact half cent after whole years rounds up

After a whole number of years, a grown amount is worked out with exact fractions. $1,000 after two years of 2.5% is exactly $1,050.625 and posts as $1,050.63 (example H12). Ordinary computer arithmetic would give $1,050.62.

Between whole years, growth uses ordinary floating-point arithmetic. A few unusual rates can put an exact half cent at a half year, where that one posting could differ by a cent. Returns and fees also use floating point, which browsers are not required to compute identically, so a posting that falls almost exactly on a half cent could differ by a cent between devices.

## Today's and future dollars

The engine works in future dollars: the amounts that would actually be paid. Today's dollars are worked out from those results and mean dollars of the plan's start month.

### Flows divide by the index of their month and balances by the next

The price index for the month k months after the start is (1 + inflation) to the power k/12. Income, spending and shortfalls happen at the start of a month and divide by that month's index. Growth, fees and balances are read at the end of the month and divide by the next month's index.

Example H5: $1,000 of cash, and $100 a month of spending that follows inflation of 1% a month.

| Month | Spending | Closing balance | Spending in today's dollars | Balance in today's dollars |
|-------|----------|-----------------|-----------------------------|----------------------------|
| 1 | $100.00 | $900.00 | $100.00 | $891.09 |
| 2 | $101.00 | $799.00 | $100.00 | $783.26 |
| 3 | $102.01 | $696.99 | $100.00 | $676.49 |
| 4 | $103.03 | $593.96 | $100.00 | $570.78 |

So the first month's income and spending read the same in both kinds of dollars, while its closing balance does not. With 0% inflation the two are identical.

### A total in today's dollars adds converted months

Each month is converted on its own, and the converted months are added. The four months of example H5 spend $406.04 in future dollars and $400.00 in today's dollars.

Today's figures are not rounded until they are shown, so each one is rounded once.

### Yearly rows are calendar years

A yearly row adds the months of one calendar year. The first and last years may be partial, and each row gives its number of months. Income, spending, shortfall and growth after fees (growth less fees) are totals. "Left over" is income less planned spending and can be negative. Cash, investments and net worth are the balances at the end of the year's last month. In today's dollars, the rows do not add up from one year's balance to the next, because inflation lowers the value of balances.

## Limits

### Entered values are limited

An amount or opening balance is from $0 to $1 trillion. A yearly return is from -50% to 50%, inflation and growth rates from -10% to 30%, and a yearly fee from 0% to 10%. The end age is at most 120.

### Results that cannot be exact are refused

Cents are exact only up to about $90 trillion. If an amount or balance would pass that, or all the money moved over the plan would (income, spending, growth and fees added together), there is no result, and the reason given is that the numbers are too large.

## Assumptions

### The starting assumptions

A saved plan records whether each value is a default or was entered.

| Assumption | Default | Reason |
|------------|---------|--------|
| Investment return per year | 6% | A judgment, not a forecast or a statistic |
| Inflation per year | 2.5% | A judgment, not a forecast. It matters a great deal to the result |
| Cash return per year | 0% | Nothing is assumed for money held as cash |
| Salary growth per year | Follows inflation | Pay keeps pace with inflation, with no raises above it |
| Expense growth per year | Follows inflation | Your spending buys the same things over time |
| Investment fees per year | 0% | No fees assumed, so fund and advice fees you pay are not counted until they are set |
| Plan to age | 95 | A long horizon, so money is not assumed to run out early |

All rates are yearly and include inflation. The return and inflation defaults are a chosen pair, about 3.4% a year above inflation. They are not a forecast, and they are not taken from any data set.

### Someone already past the default end age gets one more year

If you are already 95 or older when the plan is made, the end age is one year above your age.

## What is left out

The engine does not calculate any of these:

- Taxes. Every result is before tax.
- Contributions, employer match, or investing leftover cash
- Loans and other debts
- Social Security or pension benefits. A known amount can be included as income.
- Market ups and downs. Each account earns the same return every month.
- Real estate, mortgages or stock compensation
- More than one person

## For developers

`simulatePlan(plan, { monthlyReturn, detail })` in `src/engines/projection` is a pure function of its arguments. `compilePlan` resolves dates, monthly amounts and draw order, and the ledger is the only code that changes a balance.

### A return can differ by account and month

`monthlyReturn(accountIndex, monthIndex)` replaces the constant returns of the plan. Fees still apply.

Example H13: spending is $1,000 a month, cash is empty and there is no fee. Investment account A starts at $10,000 with monthly returns of 10%, -20% and 5%, and closes at $9,900, $7,120 and $6,426. Account B starts at $5,000 with returns of 1%, 2% and 0%, and closes at $5,050, $5,151 and $5,151.

### A loss never takes more than the balance

A return below -100%, which only `monthlyReturn` can supply, empties the account and no more.

### The summary level of detail records no entries

`detail: 'full'`, the default, records every posting in `entries`. `detail: 'summary'` moves the same money and leaves `entries` empty. Months and shortfalls are the same at both levels.
