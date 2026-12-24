import { resolve } from 'node:path'

import { projectPath } from './project.mjs'

export function selectInputs(project, options) {

    const { root, codeFiles, textFiles } = project
    const inputs = [...codeFiles, ...textFiles].map(path => projectPath(root, path))
    const paths = new Set()

    function matches(file, target) {
        return target === '' || file === target || file.startsWith(target + '/')
    }

    for (const path of options.file ?? []) {

        const target = projectPath(root, resolve(root, path))

        if (!path || !inputs.some(file => matches(file, target))) {
            throw new Error(`No selected inputs for "${path}".`)
        }

        paths.add(target)

    }

    function acceptsPath(file) {

        const selectedPath = !paths.size || [...paths].some(target => matches(file, target))
        return selectedPath

    }

    const enabled = new Set(project.rules.map(item => item.rule))
    const selected = new Set()

    for (const list of options.rule ?? []) {

        for (const value of list.split(',')) {

            const rule = Number(value)

            if (!/^\d+$/.test(value) || !enabled.has(rule)) {
                throw new Error(`Choose a rule enabled by the project settings. Received "${value}".`)
            }

            selected.add(rule)

        }

    }

    function acceptsRule(rule) {
        return enabled.has(rule) && (!selected.size || selected.has(rule))
    }

    const files = inputs.filter(acceptsPath)
    const rules = project.rules.filter(item => acceptsRule(item.rule))

    return { acceptsPath, acceptsRule, files, rules }

}
