import { execFileSync } from 'node:child_process'

export function checkMigrations(root, report) {

    const base = process.env.MIGRATION_BASE ?? 'HEAD'

    if (base !== 'HEAD' && !/^[0-9a-f]{40}$/i.test(base)) {
        throw new Error('MIGRATION_BASE must be a full Git commit SHA.')
    }

    // The first push of a new branch has no previous commit to compare.
    if (/^0{40}$/.test(base)) {
        return 'initial push'
    }

    const paths = execFileSync('git', [
        'diff', '--no-renames', '--name-only', '-z', '--diff-filter=MDT', base,
        '--', 'prisma/migrations/*/migration.sql',
    ], { cwd: root, encoding: 'utf8' })

    for (const path of paths.split('\0')) {

        if (path) {
            report(path, 1, '#57  Restore the existing migration. Put schema changes in a new migration.')
        }

    }

    return base

}
