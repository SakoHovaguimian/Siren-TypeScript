import ts from 'typescript'

import { checkFileText, checkStatements } from './file-layout.mjs'
import { checkPunctuation, checkSemicolons } from './punctuation.mjs'
import { checkSignatures } from './signature-layout.mjs'

const width = 4

function children(node) {

    if (ts.isSourceFile(node) || ts.isBlock(node) || ts.isModuleBlock(node) || ts.isCaseOrDefaultClause(node)) {
        return node.statements
    }

    if (ts.isCaseBlock(node)) {
        return node.clauses
    }

    if (ts.isClassLike(node) || ts.isInterfaceDeclaration(node) || ts.isEnumDeclaration(node) || ts.isTypeLiteralNode(node)) {
        return node.members
    }

    if (ts.isObjectLiteralExpression(node)) {
        return node.properties
    }

    if (ts.isArrayLiteralExpression(node)) {
        return node.elements
    }

}

function checkParenthesis(node, source, report) {

    const control = ts.isIfStatement(node) || ts.isForStatement(node) || ts.isForInStatement(node) ||
        ts.isForOfStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node) ||
        ts.isSwitchStatement(node) || ts.isCatchClause(node)

    if (!control && !ts.isCallExpression(node) && !ts.isNewExpression(node)) {
        return
    }

    const tokens = node.getChildren(source)
    const index = tokens.findIndex(token => token.kind === ts.SyntaxKind.OpenParenToken)

    if (index < 1) {
        return
    }

    const start = tokens[index].getStart(source)
    const gap = source.text.slice(tokens[index - 1].end, start)

    if (gap.trim()) {
        // Intervening comments need review.
        return
    }

    const line = source.getLineAndCharacterOfPosition(start).line + 1

    if (control && gap !== ' ') {
        report(line, '#79  Leave one space before the control statement parenthesis.')
    } else if (!control && gap !== '') {
        report(line, '#80  Remove the space before the call parenthesis.')
    }

}

export function checkCodeSpacing(source, context, report) {

    const lines = source.text.split('\n')
    const offsets = lines.map(line => line.match(/^[ \t]*/)[0])
    const content = new Set()
    const position = offset => source.getLineAndCharacterOfPosition(offset)
    const lineOf = node => position(node.getStart(source)).line

    function visit(node) {

        checkParenthesis(node, source, report)
        checkPunctuation(node, source, report)
        checkSignatures(node, source, offsets, context, report)
        checkStatements(node, source, report)

        // Literal data can contain arbitrary leading spaces, including before the closing backtick.
        if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {

            const end = position(node.end).line

            for (let line = lineOf(node) + 1; line <= end; line++) {
                content.add(line)
            }

        }

        const items = children(node)

        if (items?.length) {

            const root = ts.isSourceFile(node)
            const opening = root ? -1 : position(items.pos).line
            // A wrapped condition can finish farther right than the statement that owns its body.
            const parent = node.parent
            const wrapped = ts.isBlock(node) && (ts.isIfStatement(parent) || ts.isIterationStatement(parent, false))
            const heading = wrapped ? lineOf(parent) : opening
            const expected = root ? 0 : offsets[heading].length + width

            if (!root && !ts.isCaseOrDefaultClause(node)) {

                const closing = position(node.end - 1)

                if (closing.line > opening && closing.character === offsets[closing.line].length &&
                    closing.character !== offsets[heading].length) {
                    report(closing.line + 1, '#78  Align this closing delimiter with its opening line.')
                }

            }

            for (const item of items) {

                const { line, character } = position(item.getStart(source))
                const actual = offsets[line].length

                if (line > opening && character === actual && actual % width === 0 && actual !== expected) {
                    report(line + 1, '#78  Use ' + expected + ' spaces here. Each nested level adds four.')
                }

            }

        }

        ts.forEachChild(node, visit)

    }

    checkSemicolons(source, report)
    visit(source)
    checkFileText(source.text, lines, report, content)

    for (const [index, indent] of offsets.entries()) {

        if (content.has(index) || !lines[index].trim()) {
            continue
        }

        if (indent.includes('\t')) {
            report(index + 1, '#77  Replace indentation tabs with spaces.')
        } else if (indent.length % width !== 0 && !/^\s*\*/.test(lines[index])) {
            report(index + 1, '#78  Indent with four spaces per level.')
        }

    }

}
