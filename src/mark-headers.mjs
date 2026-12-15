import ts from 'typescript'

export function requiresMark(file, node) {

    const service = file.startsWith('src/services/') || /^src\/modules\/.*\/services\//.test(file)

    if (service && ts.isSourceFile(node.parent)) {

        if (ts.isFunctionDeclaration(node)) {
            return Boolean(node.name)
        }

        if (ts.isVariableStatement(node)) {

            const named = node.declarationList.declarations.some(({ initializer }) =>
                initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
            )

            return named

        }

    }

    if (!ts.isMethodDeclaration(node) && !ts.isGetAccessorDeclaration(node) && !ts.isSetAccessorDeclaration(node)) {
        return false
    }

    const moduleLayer = file.startsWith('src/modules/') &&
        (/\/(?:repositories|repository|services|controllers|routes)\//.test(file) || /(?:Repo|Service|Controller|Routes)\.ts$/.test(file))

    const declaredObject = ts.isObjectLiteralExpression(node.parent) &&
        !ts.findAncestor(node.parent, ts.isFunctionLike)

    return (service || moduleLayer || file.startsWith('src/repositories/')) &&
        (ts.isClassLike(node.parent) || declaredObject)

}

export function checkMark(node, lines, report) {

    const source = node.getSourceFile()
    const comments = ts.getLeadingCommentRanges(source.text, node.getFullStart()) ?? []

    for (const range of comments.reverse()) {

        const text = source.text.slice(range.pos, range.end)
        const match = text.match(/^\/\/ MARK: - (.+)$/)

        if (!match) {
            continue
        }

        if (/[A-Z]/.test(match[1]) && match[1] === match[1].toUpperCase()) {

            const label = source.getLineAndCharacterOfPosition(range.pos).line
            const start = source.getLineAndCharacterOfPosition(node.getStart(source))
            const indent = lines[start.line].slice(0, start.character)
            const border = indent + '// ' + '*'.repeat(38)

            if (lines[label - 1] !== border || lines[label + 1] !== border ||
                lines[label] !== indent + text.trimEnd() || start.line !== label + 3 || lines[label + 2] !== '') {
                report(node, '#71  Align both 38-star borders and MARK with the declaration. Leave one blank line below.')
            }

            return

        }

        break

    }

    report(node, '#70  Add an uppercase // MARK: - LABEL header above this declaration.')

}

export function checkSchedule(call, declaration, lines, report) {

    const file = declaration?.getSourceFile().fileName

    const registered = declaration?.name?.text === 'scheduleCronJob' &&
        /\/services\/cron\/(?:baseCronService|cronServiceInterface)\.ts$/.test(file)

    const direct = declaration?.name?.text === 'schedule' && file.includes('/node-cron/')

    if (!registered && !direct) {
        return false
    }

    const method = ts.findAncestor(call, ts.isFunctionLike)

    if (!method) {
        return false
    }

    // The generic scheduler forwards the expression chosen by its caller.
    const source = call.getSourceFile()

    if (direct && source.fileName.endsWith('/services/cron/baseCronService.ts') &&
        method.name?.text === 'scheduleCronJob' && call.arguments[0]?.text === method.parameters[1]?.name.text) {
        return false
    }

    const owner = (ts.isArrowFunction(method) || ts.isFunctionExpression(method)) && ts.isVariableDeclaration(method.parent)
        ? method.parent.parent.parent
        : method

    const start = source.getLineAndCharacterOfPosition(owner.getStart(source)).line

    if (!/^\s*\/\/ Schedule: \S/.test(lines[start - 5] ?? '') || !/^\s*\/\/ \*{38}$/.test(lines[start - 4] ?? '')) {
        report(call, '#75  Put a Schedule comment directly above the MARK header for the registration method.')
    }

    return true

}
