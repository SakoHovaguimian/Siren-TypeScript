import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

import catalog from './rules.json' with { type: 'json' }

const settingKeys = new Set(['presets', 'project', 'include', 'exclude', 'enabledRules', 'disabledRules'])
const presetNames = new Set(['obelisk', 'hono', 'prisma', 'zod', 'react', 'next'])
const extensions = ['.ts', '.tsx', '.cts', '.mts', '.js', '.mjs', '.cjs', '.jsx']
const ignored = ['**/node_modules/**', '**/dist/**', '**/coverage/**', '**/.build/**', '**/.git/**']

export function projectPath(root, path) {
    return relative(root, path).split(sep).join('/')
}

function validatePath(path) {

    if (typeof path !== 'string' || !path.trim() || isAbsolute(path) || path.split(/[\\/]/).includes('..')) {
        throw new Error(`Expected a path inside the project, received ${JSON.stringify(path)}.`)
    }

}

function projectRules(config, presets) {

    if (config.enabledRules && config.disabledRules) {
        throw new Error('Choose either enabledRules or disabledRules in .siren.json.')
    }

    const available = catalog.filter(item => {

        const applies = !item.presets || item.presets.some(name => presets.has(name))
        return item.rule && applies

    })

    const key = config.enabledRules ? 'enabledRules' : 'disabledRules'
    const numbers = new Set(config[key])

    for (const number of numbers) {

        if (!Number.isInteger(number) || number < 1 || number > catalog.at(-1).rule) {
            throw new Error(`${key} must contain rule numbers from 1 through ${catalog.at(-1).rule}.`)
        }

        if (config.enabledRules && !available.some(item => item.rule === number)) {
            throw new Error(`Rule #${number} requires a matching preset in .siren.json.`)
        }

    }

    const rules = available.filter(item => config.enabledRules ? numbers.has(item.rule) : !numbers.has(item.rule))

    if (!rules.length) {
        throw new Error('Enable at least one rule for the selected presets.')
    }

    return rules

}

function settings(root) {

    const file = resolve(root, '.siren.json')
    const config = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}

    if (!config || Array.isArray(config) || typeof config !== 'object') {
        throw new Error('.siren.json must contain an object.')
    }

    for (const key of Object.keys(config)) {

        if (!settingKeys.has(key)) {
            throw new Error(`Unknown .siren.json setting "${key}".`)
        }

        if (key === 'project') {
            validatePath(config.project)
        } else if (!Array.isArray(config[key])) {
            throw new Error(`${key} must be an array.`)
        }

    }

    for (const path of [...(config.include ?? []), ...(config.exclude ?? [])]) {
        validatePath(path)
    }

    const presets = new Set(config.presets)

    for (const preset of presets) {

        if (!presetNames.has(preset)) {
            throw new Error(`Unknown preset "${preset}". Choose from ${[...presetNames].join(', ')}.`)
        }

    }

    if (presets.has('obelisk')) {

        presets.add('hono')
        presets.add('prisma')
        presets.add('zod')

    }

    const rules = projectRules(config, presets)
    return { config, presets, rules }

}

function compilerSettings(root, project) {

    const file = resolve(root, project ?? 'tsconfig.json')
    const overrides = { allowJs: true, checkJs: false }

    if (project === undefined && !existsSync(file)) {
        return { options: overrides }
    }

    const parsed = ts.getParsedCommandLineOfConfigFile(file, overrides, {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic(diagnostic) {
            throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
        },
    })

    if (parsed.errors.length) {
        throw new Error(ts.flattenDiagnosticMessageText(parsed.errors[0].messageText, '\n'))
    }

    return parsed

}

export function loadProject(root) {

    const { config, presets, rules } = settings(root)
    const { options, fileNames, projectReferences } = compilerSettings(root, config.project)
    const obelisk = presets.has('obelisk')
    const exclude = [...ignored, ...(config.exclude ?? [])]

    if (presets.has('prisma')) {
        exclude.push('src/generated')
    }

    if (presets.has('next')) {
        exclude.push('**/.next/**', 'out')
    }

    const includes = config.include ?? ['**/*']
    const projectFiles = !config.include && fileNames ? new Set(fileNames) : undefined

    const codeFiles = ts.sys.readDirectory(root, extensions, exclude, includes).filter(path =>
        !/\.d\.[cm]?ts$/.test(path) && (!projectFiles || projectFiles.has(path))
    )

    if (!codeFiles.length) {
        throw new Error('No TypeScript or JavaScript sources in the selected project.')
    }

    const textFiles = obelisk ? obeliskTextFiles(root, exclude) : []
    const schema = resolve(root, 'prisma/schema.prisma')

    if (presets.has('prisma') && !textFiles.includes(schema) && (obelisk || existsSync(schema))) {
        textFiles.push(schema)
    }

    const program = ts.createProgram({
        rootNames: codeFiles,
        options,
        projectReferences,
    })

    return { root, program, presets, rules, codeFiles, textFiles, schema }

}

function obeliskTextFiles(root, exclude) {

    return ts.sys.readDirectory(
        root,
        undefined,
        [...exclude, 'prisma/migrations'],
        [
            '*.md', '*.txt', '*.json', '*.yaml', '*.yml', 'prisma/**/*.prisma',
            'docs/**/*.md', 'docs/**/*.txt', 'docs/**/*.json', 'docs/**/*.yaml', 'docs/**/*.yml',
            'Dockerfile', '.dockerignore', '.editorconfig', '.env.example', '.gitignore', '.nvmrc',
            '.vscode/*.json', '.github/**/*.yml', '.github/**/*.yaml', '.siren.json',
        ]
    )

}

export function obeliskHelpers(root, program) {

    if (!program.getSourceFile(resolve(root, 'src/generated/prisma/client.ts'))) {
        throw new Error('Cannot resolve the generated Prisma client. Run prisma generate and check the output path.')
    }

    function helper(file, name) {

        const source = program.getSourceFile(resolve(root, file))
        const declaration = source?.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)

        if (!declaration) {
            throw new Error(`Cannot resolve ${name} in ${file}. Check the Obelisk preset.`)
        }

        return declaration

    }

    const sendError = helper('src/app/http/response.ts', 'sendError')

    const helpers = new Set([
        sendError,
        helper('src/app/http/response.ts', 'sendSuccess'),
        helper('src/repositories/handleRepositoryError.ts', 'handleRepositoryError'),
    ])

    return { sendError, helpers }

}
