import { NAME_LIMIT } from '@/domain/plan'

/** What is wrong with the type and the name, which every other item of one of several types has. */
export function readKindAndName<Id extends string>(
  typed: { kind: string; name: string },
  kinds: readonly { id: Id }[],
  refuse: (field: string, message: string) => void,
) {
  const kind = kinds.find(({ id }) => id === typed.kind)?.id
  if (!kind) refuse('kind', 'Choose a type.')
  const name = typed.name.trim()
  if (!name) refuse('name', 'Enter name.')
  else if (name.length > NAME_LIMIT) refuse('name', `Use ${NAME_LIMIT} characters or fewer.`)
  return { kind, name }
}
