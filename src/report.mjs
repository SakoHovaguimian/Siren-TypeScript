const styles = {
    info: {
        icon: 'i',
        rgb: '137;202;255',
        background: '20;48;74',
    },
    success: {
        icon: '✓',
        rgb: '91;230;175',
        background: '17;56;47',
    },
    review: {
        icon: '!',
        rgb: '255;203;107',
        background: '65;47;20',
    },
    error: {
        icon: '✕',
        rgb: '255;128;140',
        background: '71;31;45',
    },
}

export function color(stream, value, rgb, bold = false, background) {

    const force = process.env.FORCE_COLOR

    if (process.env.NO_COLOR || force === '0' || (!stream.isTTY && !force)) {
        return value
    }

    const fill = background ? `;48;2;${background}` : ''
    return `\x1b[${bold ? '1;' : ''}38;2;${rgb}${fill}m${value}\x1b[0m`

}

export function heading(stream, level, label, title) {

    const { icon, rgb, background } = styles[level]
    const badge = color(stream, ` ${icon} ${label.padEnd(6)} `, rgb, true, background)

    return `${badge}  ${color(stream, title, '239;243;253', true)}`

}

export function count(total, name) {
    return `${total} ${name}${total === 1 ? '' : 's'}`
}

export function printFindings(findings, level, label, title) {

    const stream = process.stderr
    const branch = color(stream, '   ╰─ ', '156;174;198')
    const { rgb } = styles[level]

    const rows = [heading(stream, level, label, title), '']

    for (const { file, line, column, message } of findings) {

        const location = color(stream, `${file}:${line}:${column}`, '239;243;253', true)
        const detail = message.replace(/^(#\d+|TS\d+)/, rule => color(stream, rule, rgb, true))
        rows.push(`   ${location}`, branch + detail.replaceAll('\n', '\n      '), '')

    }

    console.error(rows.join('\n'))

}

export function printCheck(project, findings) {

    const errors = count(findings.length, 'error')
    console.log(heading(process.stdout, 'info', 'TYPECHECK', `TypeScript  ·  ${project}`) + '\n')

    if (findings.length) {
        printFindings(findings, 'error', 'ERRORS', errors)
    }

    const level = findings.length ? 'error' : 'success'
    const label = findings.length ? 'FAIL' : 'PASS'
    console.log(heading(process.stdout, level, label, errors) + '\n')

}
