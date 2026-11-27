import { PrismaClient } from '@prisma/client'
import { assertSupportPrismaCapabilities } from './supportPrismaGuard'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === 'development' && process.env.PRISMA_QUERY_LOG === 'true'
        ? ['query', 'warn', 'error']
        : ['warn', 'error'],
  })

// Share one native Prisma engine/client across all route bundles in this Node process.
globalForPrisma.prisma = db

/** Throws a diagnostic error when the runtime client was generated from an old schema. */
export function assertSupportPrismaClient(): void {
  assertSupportPrismaCapabilities(db)
}

