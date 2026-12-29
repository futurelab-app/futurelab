import { z } from 'zod'

// Zod otherwise probes for code generation, which the security policy reports as a violation.
z.config({ jitless: true })

export { z }
