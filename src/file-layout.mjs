import ts from 'typescript'

// TypeScript may attach a leading ASI guard to the preceding statement.
// Its semicolon belongs visually to the next line, e.g. ;[first] = items.
export function statementEnd(node, source) {

    const at = node.end - 1

    if (source.text[at] === ';' && /^\s*$/.test(source.text.slice(source.text.lastIndexOf('\n', at) + 1, at))) {
        return source.text.slice(0, at).trimEnd().length
    }

    return node.end

}

function isDeclaration(statement) {

    return ts.isVariableStatement(statement) || ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) || ts.isEnumDeclaration(statement) ||
        ts.isModuleDeclaration(statement) || ts.isExportAssignment(statement)

}

function checkDeclarationGap(previous, current, source, report) {

    if (!isDeclaration(previous) || !isDeclaration(current)) {
        return
    }

    // Documentation and MARK headers belong to the declaration they introduce.
    const comments = ts.getLeadingCommentRanges(source.text, current.pos)
    const start = comments?.[0]?.pos ?? current.getStart(source)
    const line = source.getLineAndCharacterOfPosition(start).line
    const gap = line - source.getLineAndCharacterOfPosition(statementEnd(previous, source)).line - 1

    const compact = ts.isVariableStatement(previous) && ts.isVariableStatement(current) ||
        ts.isTypeAliasDeclaration(previous) && ts.isTypeAliasDeclaration(current)

    if (gap !== 1 && !(compact && gap === 0)) {
        report(line + 1, '#95  Leave one blank line before the next declaration or its documentation.')
    }

}

export function checkStatements(node, source, report) {

    const items = node.statements

    if (!items?.length) {
        return
    }

    const line = offset => source.getLineAndCharacterOfPosition(offset).line
    const root = ts.isSourceFile(node)
    const clause = ts.isCaseOrDefaultClause(node)
    let previous

    for (const current of items) {

        if (ts.isEmptyStatement(current)) {
            continue
        }

        const start = line(current.getStart(source))

        if (previous && line(statementEnd(previous, source)) === start) {
            report(start + 1, '#91  Put each statement on its own line.')
        } else if (root && previous) {
            checkDeclarationGap(previous, current, source, report)
        } else if (!previous && !root && start === line(items.pos) && !(clause && ts.isBlock(current))) {
            report(start + 1, '#91  Start the first statement on a new line.')
        }

        previous = current

    }

    if (previous && !root && !clause && line(previous.end) === line(node.end)) {
        report(line(node.end) + 1, '#91  Put the closing brace after the statement on a new line.')
    }

}

export function checkFileText(text, lines, report, literalContinuations) {

    const carriageReturn = text.indexOf('\r')

    if (carriageReturn >= 0) {
        report(text.slice(0, carriageReturn).split('\n').length, '#93  Use LF line endings.')
    }

    if (text && !text.endsWith('\n')) {
        report(lines.length, '#93  Add a newline at the end of the file.')
    } else if (text.endsWith('\n\n')) {
        report(lines.length - 1, '#93  Leave only one final newline.')
    }

    for (const [index, line] of lines.entries()) {

        // A literal continuing onto the next line owns this line's trailing whitespace.
        if (!literalContinuations?.has(index + 1) && /[ \t]+\r?$/.test(line)) {
            report(index + 1, '#94  Remove trailing spaces or tabs. Leave blank lines empty.')
        }

    }

}

export function checkProjectText(file, text, report) {

    const lines = text.split('\n')
    const yaml = /\.ya?ml$/.test(file)
    const structured = yaml || file.endsWith('.json')
    const literalContinuations = new Set()
    let scalar

    for (const [index, line] of lines.entries()) {

        const prefix = line.match(/^[ \t]*/)[0]

        // Spaces and line endings in YAML script bodies can be payload data.
        if (scalar !== undefined) {

            if (!line.trim() || prefix.length > scalar) {

                literalContinuations.add(index + 1)
                continue

            }

            scalar = undefined

        }

        if (yaml && /(?:^|:\s+|-\s+)[|>][+\d-]*\s*(?:#.*)?$/.test(line)) {
            scalar = prefix.length
        }

        if (!structured || !line.trim()) {
            continue
        }

        if (prefix.includes('\t')) {
            report(index + 1, '#77  Use spaces for indentation.')
        } else if (prefix.length % 4) {
            report(index + 1, '#78  Use four spaces per indentation level.')
        }

    }

    checkFileText(text, lines, report, literalContinuations)

}
