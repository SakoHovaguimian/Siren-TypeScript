import ts from 'typescript'

function isLayer(node) {

    const path = node.getSourceFile().fileName.replaceAll('\\', '/')

    return /\/(?:services|controllers|repositories|repository|repos)\//.test(path) ||
        /(?:Service|Controller|Repo|Repository|Interface)\.ts$/.test(path) ||
        /(?:Service|Controller|Repo|Repository|Interface)$/.test(node.parent?.name?.text ?? '')

}

function requiresStack(node) {

    if (ts.isInterfaceDeclaration(node.parent) || ts.isFunctionTypeNode(node) &&
        ts.isPropertySignature(node.parent) && ts.isInterfaceDeclaration(node.parent.parent)) {
        return true
    }

    if (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isMethodSignature(node)) {
        return isLayer(node)
    }

    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionTypeNode(node)) {

        const owner = node.parent

        return (ts.isPropertyDeclaration(owner) || ts.isPropertySignature(owner) || ts.isTypeAliasDeclaration(owner) ||
            ts.isVariableDeclaration(owner)) && isLayer(owner)

    }

    return false

}

function callable(member) {

    if (ts.isFunctionLike(member)) {
        return member
    }

    if (ts.isPropertySignature(member) && member.type && ts.isFunctionTypeNode(member.type)) {
        return member.type
    }

    if (ts.isPropertyDeclaration(member) && member.initializer && ts.isFunctionLike(member.initializer)) {
        return member.initializer
    }

}

export function isWrapped(member, source) {

    const signature = callable(member)

    if (!signature) {
        return false
    }

    const start = member.getStart(source)
    const end = signature.body?.getStart(source) ?? signature.end

    return source.getLineAndCharacterOfPosition(start).line !== source.getLineAndCharacterOfPosition(end).line

}

function checkMemberGaps(node, source, report) {

    for (const [i, current] of node.members.entries()) {

        const previous = node.members[i - 1]

        if (!previous || !callable(previous) || !callable(current) || !ts.isInterfaceDeclaration(node) && !isLayer(current)) {
            continue
        }

        if (!isWrapped(previous, source) && !isWrapped(current, source)) {
            continue
        }

        // Leave JSDoc and MARK headers attached to the next declaration.
        const comments = ts.getLeadingCommentRanges(source.text, current.pos)
        const start = comments?.[0]?.pos ?? current.getStart(source)
        const gap = source.text.slice(previous.end, start).split('\n').slice(1, -1)

        if (gap.filter(line => !line.trim()).length !== 1) {
            report(source.getLineAndCharacterOfPosition(start).line + 1, '#88  Leave one blank line between methods when either signature wraps.')
        }

    }

}

export function checkSignatures(node, source, indents, context, report) {

    if (ts.isClassLike(node) || ts.isInterfaceDeclaration(node)) {

        checkMemberGaps(node, source, report)
        return

    }

    const call = ts.isCallExpression(node) || ts.isNewExpression(node)

    if (!call && !ts.isFunctionLike(node)) {
        return
    }

    const items = call ? node.arguments : node.parameters

    if (!items?.length) {
        return
    }

    const position = offset => source.getLineAndCharacterOfPosition(offset)
    const begin = position(node.getStart(source)).line
    const declaration = call ? context.checker.getResolvedSignature(node)?.declaration : node
    const helper = context.helpers.has(declaration)

    if (helper && begin !== position(node.body?.getStart(source) ?? node.end).line) {

        report(begin + 1, '#15  Keep ' + declaration.name.text + ' on one line. Prepare long inputs first.')
        return

    }

    const tokens = node.getChildren(source)
    const open = tokens.find(child => child.kind === ts.SyntaxKind.OpenParenToken)
    const close = tokens.find(child => child.kind === ts.SyntaxKind.CloseParenToken)

    if (!open || !close) {
        return
    }

    const opening = position(open.end).line
    const closing = position(close.getStart(source))
    const required = !call && !helper && items.length > 1 && requiresStack(node)

    if (opening === closing.line) {

        if (required) {
            report(begin + 1, '#88  Stack the parameters. Put each one on its own line.')
        }

        return

    }

    if (items.hasTrailingComma) {
        report(position(items.end).line + 1, '#90  Remove the final input comma.')
    }

    // A break inside an argument alone does not split the surrounding list.
    const split = items.some((item, index) => {

        const previous = index ? items[index - 1].end : open.end
        return position(item.getStart(source)).line > position(previous).line

    })

    const lastLine = position(items.at(-1).end).line

    if (!required && !split && (lastLine === closing.line || call && items.length === 1 && ts.isArrowFunction(items[0]))) {
        return
    }

    // Constructors already have diagnostics for the same layout under rule 62.
    if (ts.isConstructorDeclaration(node) && items.length > 1) {
        return
    }

    const indent = indents[opening].length
    let previous = open.end

    for (const item of items) {

        const start = position(item.getStart(source))
        const gap = source.text.slice(previous, item.getStart(source))

        if (start.line <= position(previous).line || start.character !== indent + 4 || /\n[ \t]*\n/.test(gap)) {
            report(start.line + 1, '#89  Give each input its own line, indented four spaces.')
        }

        previous = item.end

    }

    if (closing.line <= lastLine || closing.character !== indent ||
        /\n[ \t]*\n/.test(source.text.slice(items.end, close.getStart(source)))) {
        report(closing.line + 1, '#89  Align the closing parenthesis on its own line.')
    }

}
