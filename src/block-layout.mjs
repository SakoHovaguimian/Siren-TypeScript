import ts from 'typescript'

import { statementEnd } from './file-layout.mjs'

function useReceiver(statement) {

    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) {
        return
    }

    const target = statement.expression.expression

    if (!ts.isPropertyAccessExpression(target) || target.name.text !== 'use') {
        return
    }

    let owner = target.expression

    while (ts.isPropertyAccessExpression(owner)) {
        owner = owner.expression
    }

    if (ts.isIdentifier(owner) || owner.kind === ts.SyntaxKind.ThisKeyword) {
        return target.expression.getText().replace(/\s/g, '')
    }

}

function createsRouter(previous, name) {

    if (!ts.isVariableStatement(previous)) {
        return false
    }

    const created = previous.declarationList.declarations.some(({ name: id, initializer }) =>
        ts.isIdentifier(id) && id.text === name && initializer && ts.isNewExpression(initializer) &&
        ['AppRoute', 'Hono', 'OpenAPIHono'].includes(initializer.expression.getText())
    )

    return created

}

function checkRouter(previous, current, gap, report) {

    const name = useReceiver(current)

    if (!name) {
        return
    }

    const prior = useReceiver(previous)

    if (!prior && !createsRouter(previous, name)) {
        return
    }

    if (prior === name && gap !== 0) {
        report(current, '#20  Keep consecutive .use() calls on this router together.')
    } else if (prior !== name && gap !== 1) {
        report(current, '#20  Leave one blank line before the first .use() on this router.')
    }

}

// Imports, types and declarations have their own grouping rules. A variable with
// an initializer is executable, including a top-level object or a wrapped call.
function isAction(node) {

    return !ts.isImportDeclaration(node) && !ts.isImportEqualsDeclaration(node) && !ts.isExportDeclaration(node) &&
        !ts.isTypeAliasDeclaration(node) && !ts.isInterfaceDeclaration(node) && !ts.isFunctionDeclaration(node) &&
        !ts.isClassDeclaration(node) && !ts.isEnumDeclaration(node) && !ts.isModuleDeclaration(node)

}

export function checkBlockLayout(source, lines, presets, report) {

    const text = source.text
    const line = offset => source.getLineAndCharacterOfPosition(offset).line
    const start = node => line(node.getStart(source))
    const end = node => line(statementEnd(node, source))
    const wrapped = node => start(node) !== end(node)
    const empty = index => lines[index]?.trim() === ''

    function padding(node, items, expected, rule) {

        const first = line(items.pos)
        const last = end(node)

        if (first === last) {
            return
        }

        let above = first
        let below = last

        while (above + 1 < last && empty(above + 1)) {
            above++
        }

        while (below - 1 > first && empty(below - 1)) {
            below--
        }

        if (above - first !== expected || last - below !== expected) {

            const advice = expected ? 'Leave one blank line inside both ends.' : 'Remove blank lines just inside the delimiters.'
            report(node, `${rule}  ${advice}`)

        }

    }

    function checkBody(node) {

        const items = node.statements

        if (!items.length) {

            const opening = node.getStart(source) + 1
            const inside = text.slice(opening, node.end - 1)

            if (!inside.trim()) {

                if (inside.length) {
                    report(node, '#12  Keep empty braces together as {}.')
                }

                return

            }

            if (start(node) === end(node) || lines[start(node)].slice(opening - source.getLineStarts()[start(node)]).trim() ||
                lines[end(node)].trimStart()[0] !== '}') {
                report(node, '#12  Keep the comment on its own line between the braces.')
            }

            padding(node, items, 0, '#12')
            return

        }

        const expanded = items.length > 1 || wrapped(items[0])
        const rule = ts.findAncestor(node.parent, ts.isBlock) ? '#13' : '#12'
        padding(node, items, expanded ? 1 : 0, rule)

    }

    function checkSwitch(node) {

        if (!node.clauses.length) {
            return
        }

        padding(node, node.clauses, 1, '#17')

        for (const [index, clause] of node.clauses.entries()) {

            const previous = node.clauses[index - 1]
            const first = clause.statements[0]

            if (previous) {

                const expected = previous.statements.length ? 1 : 0
                const before = ts.getLeadingCommentRanges(text, clause.pos)?.[0]?.pos ?? clause.getStart(source)

                if (line(before) - end(previous) - 1 !== expected) {
                    report(clause, expected ? '#17  Leave one blank line between cases.' : '#17  Keep shared labels together.')
                }

            }

            if (first && empty(line(clause.statements.pos) + 1) && start(first) !== line(clause.statements.pos)) {
                report(first, '#17  Keep the first action with its case label.')
            }

        }

    }

    function checkGap(items, index) {

        const current = items[index]
        const previous = items[index - 1]

        if (!previous || ts.isEmptyStatement(previous) || ts.isEmptyStatement(current)) {
            return
        }

        // An explanation travels with the code it introduces. A trailing
        // comment on the previous line stays with the previous statement.
        const leading = ts.getLeadingCommentRanges(text, current.pos)
        const next = leading?.[0]?.pos ?? current.getStart(source)
        const gap = line(next) - end(previous) - 1

        if (gap < 0 || ts.isImportDeclaration(previous) || ts.isImportDeclaration(current)) {
            return
        }

        // A return also needs a gap after a multiline local declaration.
        const left = (isAction(previous) || ts.isReturnStatement(current)) && wrapped(previous)
        const right = isAction(current) && wrapped(current)

        if (left || right) {

            if (gap !== 1) {

                const rule = left && ts.isReturnStatement(current) ? '#31' : '#14'
                const side = left ? 'after the previous' : 'before this'
                report(current, `${rule}  Leave one blank line ${side} multiline statement.`)

            }

            return

        }

        if (gap > 1) {

            report(current, '#21  Keep at most one consecutive blank line.')
            return

        }

        if (leading?.length || text.slice(previous.end, next).trim()) {
            return
        }

        if (presets.has('hono')) {
            checkRouter(previous, current, gap, report)
        }

        if (!ts.isReturnStatement(current)) {
            return
        }

        // The gap under review cannot itself reset the count.
        const earlier = items[index - 2]
        const consecutive = earlier && start(previous) === end(earlier) + 1
        const expected = consecutive ? 1 : 0

        if (gap !== expected) {

            report(current, consecutive
                ? '#30  Leave one blank line before return after several steps.'
                : '#30  Keep return beside the single short statement above it.')

        }

    }

    function visit(node) {

        if (ts.isBlock(node)) {
            checkBody(node)
        } else if (ts.isCaseBlock(node)) {
            checkSwitch(node)
        } else if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node) || ts.isTypeLiteralNode(node)) {
            padding(node, node.properties ?? node.elements ?? node.members, 0, '#19')
        }

        if (ts.isIfStatement(node)) {

            if (!ts.isBlock(node.thenStatement)) {
                report(node.thenStatement, '#18  Put braces around this if branch.')
            }

            if (node.elseStatement && !ts.isIfStatement(node.elseStatement) && !ts.isBlock(node.elseStatement)) {
                report(node.elseStatement, '#18  Put braces around this else branch.')
            }

        } else if (ts.isIterationStatement(node, false) && !ts.isBlock(node.statement)) {
            report(node.statement, '#18  Put braces around the loop body.')
        }

        if (node.statements) {

            for (let index = 1; index < node.statements.length; index++) {
                checkGap(node.statements, index)
            }

        }

        ts.forEachChild(node, visit)

    }

    visit(source)

}
