import ts from 'typescript'

const kind = ts.SyntaxKind

export function checkSemicolons(source, report) {

    const text = source.text

    for (const { index: at } of text.matchAll(/;/g)) {

        const token = ts.getTokenAtPosition(source, at)

        if (token.kind !== kind.SemicolonToken || token.getStart(source) !== at) {
            continue
        }

        const owner = token.parent

        if (ts.isForStatement(owner) || ts.isEmptyStatement(owner) && !ts.isSourceFile(owner.parent) &&
            !ts.isBlock(owner.parent) && !ts.isCaseOrDefaultClause(owner.parent)) {
            continue
        }

        // A line starting with an expression can continue the preceding statement.
        const next = ts.findNextToken(token, source, source)
        const start = next?.getStart(source)
        const { line, character } = source.getLineAndCharacterOfPosition(at)
        const leading = !text.slice(text.lastIndexOf('\n', at) + 1, at).trim()

        if (next && '([+-/`<'.includes(text[start]) && next.kind !== kind.PlusPlusToken && next.kind !== kind.MinusMinusToken &&
            (leading && text.slice(0, at).trim() || line < source.getLineAndCharacterOfPosition(start).line)) {
            continue
        }

        const message = ts.isTypeElement(owner)
            ? '#87  Remove the semicolon. Separate inline type members with commas.'
            : '#87  Remove the optional semicolon.'

        report(line + 1, message, character + 1)

    }

}

function checkCommas(items, source, report) {

    for (const [i, current] of items.entries()) {

        const previous = items[i - 1]

        if (!previous || ts.isOmittedExpression(previous) || ts.isOmittedExpression(current)) {
            continue
        }

        const gap = source.text.slice(previous.end, current.getStart(source))

        if (/^[ \t]*,[ \t]*$/.test(gap) && gap !== ', ') {
            report(source.getLineAndCharacterOfPosition(previous.end).line + 1, '#81  Use one space after the comma.')
        }

    }

}

function checkLiteral(node, source, report) {

    const items = node.properties ?? node.elements
    const last = items.at(-1)

    if (!last || ts.isOmittedExpression(last) || items.hasTrailingComma) {
        return
    }

    // Rule 47 allows the short enum list to keep its local comma style.
    const call = node.parent

    if (ts.isArrayLiteralExpression(node) && ts.isCallExpression(call) && call.expression.name?.text === 'enum') {
        return
    }

    const line = source.getLineAndCharacterOfPosition(last.end).line

    if (line < source.getLineAndCharacterOfPosition(node.end - 1).line) {
        report(line + 1, '#90  Add a final comma before the closing line of this literal.')
    }

}

export function checkPunctuation(node, source, report) {

    function space(left, right, message, allowWrap = false) {

        if (!left || !right) {
            return
        }

        const gap = source.text.slice(left.end, right.getStart(source))

        if (gap !== ' ' && !gap.trim() && !(allowWrap && /[\r\n]/.test(gap))) {
            report(source.getLineAndCharacterOfPosition(left.end).line + 1, message)
        }

    }

    const token = (parent, type) => {

        const matchingToken = parent.getChildren(source).find(child => child.kind === type)
        return matchingToken

    }

    ts.forEachChild(node, () => {}, items => checkCommas(items, source, report))

    if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) {
        checkLiteral(node, source, report)
    }

    const operatorMessage = '#82  Use one space on each inline side of the operator.'

    if (ts.isBinaryExpression(node) && node.operatorToken.kind !== kind.CommaToken) {

        space(node.left, node.operatorToken, operatorMessage, true)
        space(node.operatorToken, node.right, operatorMessage, true)

    } else if ((node.initializer && !ts.isJsxAttribute(node)) || ts.isTypeAliasDeclaration(node)) {

        const equals = token(node, kind.EqualsToken)

        if (equals) {

            const left = ts.isTypeAliasDeclaration(node)
                ? token(node, kind.GreaterThanToken) ?? node.name
                : node.type ?? node.exclamationToken ?? node.questionToken ?? node.name

            space(left, equals, operatorMessage, true)
            space(equals, node.initializer ?? node.type, operatorMessage, true)

        }

    }

    const value = ts.isPropertyAssignment(node) ? node.initializer : node.type

    if (value) {
        space(token(node, kind.ColonToken), value, '#83  Put one space after the colon.', true)
    }

    const braceMessage = '#84  Put the opening brace beside the end of the heading.'

    if (ts.isBlock(node) || ts.isCaseBlock(node) || ts.isModuleBlock(node)) {

        const children = node.parent.getChildren(source)
        space(children[children.indexOf(node) - 1], node, braceMessage)

    } else if (ts.isClassLike(node) || ts.isInterfaceDeclaration(node) || ts.isEnumDeclaration(node)) {

        const children = node.getChildren(source)
        const index = children.findIndex(child => child.kind === kind.OpenBraceToken)
        space(children[index - 1], children[index], braceMessage)

    }

    const joinMessage = '#85  Keep else, catch and finally beside the closing brace.'

    if (ts.isIfStatement(node) && node.elseStatement && ts.isBlock(node.thenStatement)) {
        space(node.thenStatement, token(node, kind.ElseKeyword), joinMessage)
    } else if (ts.isTryStatement(node)) {

        space(node.tryBlock, node.catchClause, joinMessage)
        space(node.catchClause ?? node.tryBlock, token(node, kind.FinallyKeyword), joinMessage)

    }

}
