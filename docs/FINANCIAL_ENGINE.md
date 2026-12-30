# How FutureLab calculates

This document states every rule of the FIRELab projection engine, with a small example of each. All amounts and people in the examples are made up.

**Engine version: 2.** A change to any rule here changes results, so it raises the engine version.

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

A yearly amount with no chosen month is split by calendar month into whole cents that add up to it exactly. Month j (January is 1) gets the yearly amount times j/12, rounded, less the same for month j - 1.

Example H4: $1,000 a year posts $83.33, $83.34 and $83.33 in January, February and March, and the same pattern in each later quarter.

### A yearly amount can be paid in one month

A yearly income or expense can name the month it is paid, such as a bonus in March or a tax bill in December. It then posts whole in that month and nothing in the other eleven. Its growth is counted to the month it posts, and it posts only while the item runs, so a December bill that ends in December is not paid that December. A month that has already passed in the first year is not paid until the next.

Example H22: a $10,000 yearly bonus paid in March follows 3% inflation. From a plan start in January 2027 it pays $10,049.39 in March 2027 and $10,350.87 in March 2028. From a start in April 2027 it first pays in March 2028.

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

Each month runs in this order:

1. Income
2. [Savings from pay](#savings)
3. The employer match
4. Loan interest and payments
5. Expenses
6. [Cash is refilled](#money-left-over-refills-cash-first) from what is left
7. Savings from what is left
8. The rest goes to [the place you chose](#the-rest-goes-where-you-choose)
9. Growth and fees
10. The change in value of property

The balances left after that are the month's closing balances.

### Income arrives before spending

Income is paid into the first cash account. It can pay for loan payments and expenses in the same month: with no savings, $1,000 of income covers $1,000 of spending with no shortfall.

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

The plan's investment fee, like its investment return, applies to every account that is not cash. Any account can have its own return and its own fee, which replace the plan's. A cash account pays a fee only if it has its own.

## Spending and shortfalls

### Cash is spent before investments

Loan payments and expenses are paid from cash accounts first, then from the other accounts, except a 529. With $500 in cash, $1,000 invested and $600 of spending, cash ends at zero and $900 stays invested.

Cash accounts are checking, savings, money market, certificate of deposit, and cash or other savings.

### Other accounts are drawn in the order they were created

Example H14: cash holds $500, investment account A $1,000 and investment account B $1,000. Spending $1,800 in one month leaves $0 in cash, $0 in A and $700 in B. Retirement, health and every other kind of account takes its place in the same order. Several cash accounts are also drawn in the order they were created.

### A 529 is never spent

Spending and loan payments never draw on a 529 education savings account. Its balance still counts in net worth, but not in what is said to be left at the end of the plan. With $500 in cash, a 529 holding $1,000, a brokerage account holding $1,000 and $800 of spending, cash ends at $0, the brokerage account at $700 and the 529 at $1,000.

### Expenses are paid in the order of the list

When the money runs out, expenses earlier in the plan's list are paid first. With $700 of cash and two $500 expenses, the first is paid in full and the second is $300 short.

### A shortfall is recorded and never carried forward

Spending that no account can cover is a shortfall. It is not borrowed, not owed in later months and earns no interest. No account goes below zero. Part of a loan payment that no account can cover is a shortfall too, but that money was already owed, so it [stays owed](#an-unpaid-loan-payment-stays-owed).

The projection records every cent of a shortfall. The verdict, chart and table show a month as short only when at least 50 cents of loan payments and spending together is missing, because splitting yearly amounts into months can leave income a cent below spending. Months below that count as zero in the totals shown.

Example H1: $1,000 of cash and $400 of spending a month closes at $600, $200, $0 and $0, with shortfalls of $200 in the third month and $400 in the fourth, $600 in total.

So $400 of spending that cannot be paid in one month takes nothing from $1,000 received in the next.

## Savings

Each account can have one saving: a share of a salary, or a set amount. A saving comes out of the paycheck or from what is left. It moves money from the cash account that receives income, so a saving into that account itself posts nothing. A saving whose income was deleted posts nothing.

### Paycheck savings come before spending

A saving from the paycheck is posted right after income, before loans and expenses, in the order of the list. It is a share of what its salary paid that month, rounded half up to a cent, or a set amount. It is never more than what the salary pays that month, less what earlier savings took from the same salary. So with savings of 80% and then 30% from $5,000 of pay, $4,000 and then $1,000 are saved.

When what is left does not cover spending, the spending draws on cash and then on other accounts as usual. With $1,000 of cash, $5,000 of pay, a $500 saving and $5,000 of spending, $500 is saved, and cash ends at $500.

A set amount is split over the months like any [amount](#amounts): $100 a week posts $433.33, $433.34 and $433.33. It can stay the same or grow, and it is entered in plan-start dollars even when its salary starts later. So $500 a month that follows 3% inflation posts $500.00 in the first month, $501.23 in the second and $515.00 in the thirteenth.

### Savings stop with their salary

A saving from the paycheck posts only in the months its salary pays, and so does the match. Born in June 1967 and retiring at 60, a $60,000 salary and its savings last post in May 2027. A share of a yearly bonus is saved in the month the bonus is paid.

A set amount from pay that arrives in one month, once a year or only once, is saved whole in that month: a year of the saving. From $20,000 paid each March, $5,000 a year saves $5,000 in March, and $100 a month saves $1,200. It is still never more than what is left of that pay.

### The employer match is counted once

A match is one rate on what you save, such as half, and can stop at a share of the salary: half of your saving, up to 6% of pay. It is paid by the employer into the account that holds it. It is not income and not part of what is left over. With $5,000 of pay, a saving of 10% and that match, $500.00 is saved and the employer adds $150.00, so net worth grows by $5,150.00 before any spending.

The match counts what was saved, not what was asked for, and applies only to account types that have one: retirement accounts from work, deferred compensation and health savings accounts.

### One match can count several accounts

A match counts the paycheck saving into its own account. On a retirement account from work, it also counts savings from the same salary into other such accounts that have no match of their own. When two accounts have a match, the one higher in the list of accounts counts them. So no saving is counted twice. A health savings account match counts only its own saving.

On $5,000 of pay, account A saves 4% with half matched up to 6%, B saves 2% with all of it matched up to 3%, and C saves 3% with no match. A counts its own $200.00 and C's $150.00, up to $300.00, and the employer adds $150.00. B counts its own $100.00 and gets $100.00.

## Money left over

What is left in a month is its income less savings from pay, less the loan payments and expenses that were paid, when that is above zero. A month that spends more than it earns has nothing left.

### Other savings use only what is left

Savings from what is left are filled in the order of the list. Each takes what it asks for or what remains, whichever is less, and is not made up for later. None is ever funded by a withdrawal: with $500 of pay and $900 of spending, a $500 saving gets nothing, although $50,000 is invested.

With $700 left, a first saving of $500 and a second of $400 get $500 and $200. In the other order they get $400 and $300.

A share of a salary is a share of what it paid that month, so it stops when the salary does. A set amount runs from the plan start until the salary it names stops, or to the end of the plan when it names none, as long as money is left over.

### Money left over refills cash first

You set an amount of cash to keep. Only the account that receives income counts toward it. Before any saving from what is left, what is left stays in that account until it holds that amount. It is in plan-start dollars and rises with inflation: $10,000 is $10,300 after a year of 3% inflation. Spending may still use cash below it, and an amount of $0 refills nothing.

With $5,000 of cash to keep, $1,000 of pay, $700 of spending a month and $2,000 more in February, February ends with $3,300 of cash. March to July refill $300 each, August refills $200 and leaves $100, and from September all $300 is free again.

### The rest goes where you choose

What remains after every saving goes to the account you choose. Until you choose one, or if you choose cash or the account that receives income, it stays in cash. Nothing is invested on your behalf. $500 of income with no spending leaves $500 in cash, while $10,000 invested at 6% grows on its own to $10,048.68.

## Loans

A loan has a balance, a yearly interest rate and a monthly payment. Loans lower net worth until they are paid off. A loan with nothing owed posts nothing.

### Interest on a loan is a twelfth of the yearly rate

Each month a loan is charged its balance times its yearly rate divided by 12, rounded half up to a cent with exact fractions, and then it is paid. This differs from investment returns, which [compound to the yearly rate](#twelve-months-of-growth-make-exactly-the-yearly-rate): $10,000 at 12% is charged $100.00 in a month, where a 12% return on $10,000 would add $94.89. Interest on $100.50 at 12% is $1.005, which is charged as $1.01.

A payment equal to the month's interest leaves the debt as it was, a cent more lowers it by a cent and a cent less raises it by a cent.

Example H16: $10,000 at 24% paying $150 a month owes $10,050.00, $10,101.00 and $10,153.02 after three months.

Some loans, such as US federal student loans, add interest every day. They come out slightly different here.

### Loan payments come before expenses

After income, each loan is charged and paid in the order of the list, and then the expenses are paid. So when the money runs short, it is the last expenses that go unpaid. With $500 in cash, a $400 payment and $300 of spending, the payment is made in full and the spending is $200 short.

### The last loan payment is what is still owed

A payment is the smaller of the monthly payment and what is owed, so the last one is usually smaller, and nothing is posted after it.

Example H15: $10,000 at 12% paying $2,000 a month.

| Month | Interest | Payment | Owed after |
|-------|----------|---------|------------|
| 1 | $100.00 | $2,000.00 | $8,100.00 |
| 2 | $81.00 | $2,000.00 | $6,181.00 |
| 3 | $61.81 | $2,000.00 | $4,242.81 |
| 4 | $42.43 | $2,000.00 | $2,285.24 |
| 5 | $22.85 | $2,000.00 | $308.09 |
| 6 | $3.08 | $311.17 | $0.00 |

Example H17: $20,000 at 6% paying $386.66 from January 2027 is paid 60 times. The last payment, in December 2031, is $386.41, and the interest comes to $3,199.35.

The loan form says when a loan is paid off with the same arithmetic. It gives no month when that would take more than 1,440 months or never happen.

### An unpaid loan payment stays owed

What no account can cover is recorded as short for that loan. It is still part of the balance, so it earns interest like the rest. No new debt is created to pay it.

Example H19: with $300 in cash, a $400 loan at 12% paying $400 is charged $4.00. $300 is paid, $100 is short and $104.00 stays owed. The next month adds $1.04, and the $105.04 is short.

### A lowered expense gives up twelve payments a year

When a new loan is entered and an expense already includes its payment, the loan form offers to lower that expense, so that the payment is not counted twice. A year of the expense gives up twelve payments, and what is left is divided by the times the expense is paid in a year, rounded half up to a cent. There is no offer for a one-time expense, or when a year of the expense is less than twelve payments. The expense is lowered only if that is chosen, and it stays lowered after the loan is paid off.

Example: with a $400 payment, $24,000 a year becomes $19,200 a year, and $1,000 a week becomes $907.69 a week.

## Property

A home, other real estate, a vehicle or anything else of value is entered with what it is worth today. It counts in net worth.

### Property changes by its own yearly rate and is never spent

Each property follows inflation, stays the same or has its own yearly rate, which may be negative. The rate is turned into a monthly one as [investment returns](#twelve-months-of-growth-make-exactly-the-yearly-rate) are, and each month's change is rounded to a cent. No fee is taken, and nothing is ever paid from property: with no cash and $1,000 of spending, a $400,000 home does not cover any of it.

Example H20: a $400,000 home at 3% gains $986.51, then $988.94, and is worth $412,000.00 after 12 months.

Example H21: a $30,000 car at -15% loses $403.56, then $398.13, and is worth $25,500.00 after 12 months.

A home is not linked to its mortgage, which is entered as a loan of its own, and property is never sold.

## What the results say about savings

Both figures below are read from the projection. They move no money.

### Paycheck savings that leave too little are warned about by the year

Saving from pay can leave less than the spending and loan payments of a month, and savings you already have then cover the difference. The warning adds up each calendar year, over the months with savings from pay: what was saved, and what spending and loan payments took beyond pay less those savings. It shows the smaller of the two, for the first year in which that is at least 50 cents in both future and today's dollars, and names the first month of that year that was short. A part that nothing could cover is a [shortfall](#a-shortfall-is-recorded-and-never-carried-forward), not part of this figure.

With $5,000 of pay, $500 saved and $4,700 of spending, $200 comes from cash each month, and the year is warned about with $2,400. With $4,300 of spending and a $2,400 property tax in December, December alone is short, but the year's pay covers the year's spending and there is no warning.

### Leftover money is asked about for one full year

To ask where leftover money should go, one year is named, with its "Left over" and the part of it still left after [refilling cash](#money-left-over-refills-cash-first) and all savings. It is the first full calendar year in which that part is at least 50 cents, or, when no full year has as much, the first partial one. Money that only refills cash does not count. So a plan that starts in July 2027 with money left every month names 2028. The year is picked from future dollars, so both kinds of dollars name the same one.

A year's "Left over" also takes off what its months spent beyond their income, so in a year with such months it can be less than the part still left.

## Rounding

Money is held as whole cents, rounded half away from zero. Rates are never rounded, apart from the reading of amount growth rates described above.

### Halves round away from zero

Half a cent rounds up for a gain and down for a loss. A return of 6.25% in one month on $2.00 is 12.5 cents, which posts as 13 cents. A loss of the same size posts as -13 cents.

### Each posting is rounded to whole cents

Every income, loan interest, loan payment, expense, growth, fee and change in value is a posting of whole cents, and later months build on the rounded figure. $1.00 earning 0.4% a month earns less than half a cent each time, so it is still $1.00 after a year. A yearly amount is first split into whole-cent monthly shares, and a share that grows is rounded once more when it is posted.

### An exact half cent after whole years rounds up

After a whole number of years, a grown amount is worked out with exact fractions. $1,000 after two years of 2.5% is exactly $1,050.625 and posts as $1,050.63 (example H12). Ordinary computer arithmetic would give $1,050.62.

Between whole years, growth uses ordinary floating-point arithmetic. A few unusual rates can put an exact half cent at a half year, where that one posting could differ by a cent. Returns and fees also use floating point, which browsers are not required to compute identically, so a posting that falls almost exactly on a half cent could differ by a cent between devices.

## Today's and future dollars

The engine works in future dollars: the amounts that would actually be paid. Today's dollars are worked out from those results and mean dollars of the plan's start month.

### Flows divide by the index of their month and balances by the next

The price index for the month k months after the start is (1 + inflation) to the power k/12. Income, loan payments and interest, spending and shortfalls happen at the start of a month and divide by that month's index. Growth, fees, changes in value, balances, property and what is owed are read at the end of the month and divide by the next month's index.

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

### Each line of a breakdown is rounded once

The breakdown of a month or year lists the movements behind it. In today's dollars each movement is divided as above: growth, fees and changes in value by the next month's index, and everything else by its own month's. A line adds its converted movements and is rounded once, when it is shown. The balance at the start is the one at the end of the month before, divided as that month's closing balance is. At the start of the plan it is the opening balance, which is not converted.

Example: with inflation of 1% a month, $1.50 of spending a month that stays the same is $5.91 over four months in today's dollars. Rounding each month before adding would give $5.92.

### What a rounded breakdown leaves over is named

In today's dollars the start and the lines need not add up to the end, because each is rounded on its own and because inflation lowers the value of money that is held. Net worth and each account, property and loan then show a line "Inflation and rounding": the rounded end, less the rounded start and the rounded lines. It is left out when it is zero. Future dollars are whole cents throughout, so they never have it.

Example H5, second month, in today's dollars: cash starts at $891.09, spends $100.00 and ends at $783.26, so the line is -$7.83.

### Yearly rows are calendar years

A yearly row adds the months of one calendar year. The first and last years may be partial, and each row gives its number of months. Income, savings, what an employer adds, loan payments, spending, shortfall and growth after fees (growth less fees, of accounts and not of property) are totals. "Left over" is income less savings from pay, other savings, planned spending and loan payments, and can be negative. What an employer adds is not part of it. Cash, investments, retirement accounts, property, what is owed and net worth are the balances at the end of the year's last month.

Investments are every account that is not cash, and retirement accounts are the part of them held for retirement, such as a 401(k) or an IRA. Net worth is all accounts and property less what is owed. In today's dollars, the rows do not add up from one year's balance to the next, because inflation lowers the value of balances.

## Restarting a plan

A restart moves the start of a saved plan to a later month and takes what every account, property and loan is worth then. It changes the saved plan, not how a plan is projected.

### Restarting a plan raises amounts by their own rate

An amount counted from the plan start is stated in the dollars of the start month, so a later start would change what it means. Each such amount is therefore raised by its own rate for the months between the old start and the new one: the amount times (1 + rate) to the power k/12, rounded once to a cent. Nothing is raised past the [largest amount](#entered-values-are-limited) a plan holds.

| What the plan holds | After a restart |
|---------------------|-----------------|
| Account balances, property values, what is owed and the payment of each loan | What you enter, as of the new start month |
| Income and expenses that follow inflation, salary growth or expense growth, also those that start later | Raised by that rate |
| Income and expenses with a custom rate that start now | Raised by their own rate |
| Set savings that follow inflation or have their own rate | Raised by that rate |
| The amount to keep in cash | Raised by inflation. It keeps its mark, and the new cash balance does not change it |
| A default end age | Worked out again from your age at the new start |
| An entered end age | Kept. A higher one is asked for when you have reached it |
| Amounts that stay the same, and custom rates that start in a chosen month, at an age or at retirement | Not changed |
| Savings shares, matches, loan rates, property changes, returns, fees, assumptions, where leftover money goes, retirement age, and every chosen month or age | Not changed |
| Income and expenses that have ended or happened, and savings whose salary has ended or was deleted | Kept as they are |
| A one-time amount dated now | Dated in the old start month, so that it is not counted again |

Example: with 3% inflation, $2,000.00 a month of rent is $2,121.80 after 24 months and $2,034.78 after 7. With 5% salary growth, a $60,000.00 salary is $66,150.00 after 24 months; raised by inflation it would be $63,654.00, which would lower every later year. $1,000.00 a month with a custom 4% rate that starts now is $1,081.60 after 24 months, and stays $1,000.00 when it starts in a chosen month.

So a restart with exactly the balances the projection expected leaves the later amounts as they were, apart from cents of rounding.

After a restart, [today's dollars](#todays-and-future-dollars) mean dollars of the new start month, so figures shown that way change for that reason alone.

## Limits

### Entered values are limited

An amount or opening balance is from $0 to $1 trillion. A yearly return is from -50% to 50%, inflation and growth rates from -10% to 30%, and a yearly fee from 0% to 10%. The end age is at most 120.

### Results that cannot be exact are refused

Cents are exact only up to about $90 trillion. If an amount, a balance or a debt would pass that, or all accounts and property together would, or all debts together, or all the money moved over the plan (income, loan payments, interest, spending, savings, employer match, growth, fees and changes in value added together), there is no result, and the reason given is that the numbers are too large.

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

- Taxes. Every result is before tax, so real results will be worse.
- Penalties for taking retirement money early
- Yearly contribution limits. A saving is posted in full, however large.
- Employer matches with more than one step, employer money you get without saving, and yearly corrections of an uneven match
- Extra loan payments, changing interest rates and interest that builds up daily
- Social Security or pension calculation. A known amount can be entered as income.
- Market ups and downs. Each account earns the same return every month.
- Linking a home to its mortgage, or selling property
- Stock compensation
- More than one person

## For developers

`simulatePlan(plan, { monthlyReturn, detail })` in `src/engines/projection` is a pure function of its arguments. `compilePlan` resolves dates, monthly amounts, savings, matches and draw order, `savings.ts` says what each saving posts, and the ledger is the only code that changes a balance. It numbers its pools: the accounts, then the loans, then the property. A debt is held as zero or less.

### A return can differ by account and month

`monthlyReturn(accountIndex, monthIndex)` replaces the constant returns of the plan. Fees still apply.

Example H13: spending is $1,000 a month, cash is empty and there is no fee. Investment account A starts at $10,000 with monthly returns of 10%, -20% and 5%, and closes at $9,900, $7,120 and $6,426. Account B starts at $5,000 with returns of 1%, 2% and 0%, and closes at $5,050, $5,151 and $5,151.

### A loss never takes more than the balance

A return below -100%, which only `monthlyReturn` can supply, empties the account and no more.

### The summary level of detail records no entries

`detail: 'full'`, the default, records every posting in `entries`. `detail: 'summary'` moves the same money and leaves `entries` empty. Months and shortfalls are the same at both levels.
