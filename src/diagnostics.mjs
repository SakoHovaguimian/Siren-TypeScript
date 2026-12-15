// Keep output stable across file systems and print each finding once.
export function createDiagnostics({ acceptsPath, acceptsRule }) {

    const unique = new Map()

    function add(file, line, message, column = 1, review = false) {

        const code = message.match(/^#(\d+)\s+/)
        const rule = code ? Number(code[1]) : 0

        if (!acceptsPath(file) || rule && !acceptsRule(rule)) {
            return
        }

        const finding = {
            path: file,
            line,
            column,
            rule,
            severity: review ? 'review' : 'error',
            message: code ? message.slice(code[0].length) : message,
        }

        unique.set(JSON.stringify(finding), finding)

    }

    function findings() {

        const ordered = [...unique.values()]

        ordered.sort((a, b) => {

            if (a.path !== b.path) {
                return a.path < b.path ? -1 : 1
            }

            return a.line - b.line || a.column - b.column || a.rule - b.rule

        })

        return ordered

    }

    return { add, findings }

}
