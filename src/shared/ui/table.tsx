import * as React from 'react'
import { cn } from 'cn'

// No scrolling wrapper: the caller's region scrolls, so that a sticky header and first column stay with it. Borders are
// separate so that they move with a sticky cell.
function Table({ className, ...props }: React.ComponentProps<'table'>) {
  return (
    <table
      data-slot="table"
      className={cn('w-full border-separate border-spacing-0 text-sm tabular-nums', className)}
      {...props}
    />
  )
}

function TableHeader(props: React.ComponentProps<'thead'>) {
  return <thead data-slot="table-header" {...props} />
}

function TableBody(props: React.ComponentProps<'tbody'>) {
  return <tbody data-slot="table-body" {...props} />
}

function TableRow(props: React.ComponentProps<'tr'>) {
  return <tr data-slot="table-row" {...props} />
}

function TableHead({ className, ...props }: React.ComponentProps<'th'>) {
  return (
    <th
      data-slot="table-head"
      className={cn('border-b px-2 py-2 text-left align-top font-medium', className)}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<'td'>) {
  return (
    <td
      data-slot="table-cell"
      className={cn('border-b px-2 py-2 text-right align-top whitespace-nowrap', className)}
      {...props}
    />
  )
}

export { Table, TableHeader, TableBody, TableRow, TableHead, TableCell }
