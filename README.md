<p align="center">
  <img src="Assets/Siren.png" width="168" alt="A gold alarm beacon with a siren’s profile and a wave cut into its silhouette">
</p>

<h1 align="center">Siren TypeScript</h1>

<p align="center">A read-only TypeScript and JavaScript linter for people and coding agents.</p>

For Swift and SwiftUI, use [Siren Swift](https://github.com/SakoHovaguimian/Siren-Swift).

Run `siren-ts` from your project root. Each violation points to a file, line, column and numbered rule. Make the suggested change and run the command again. Review notes call out decisions that need a reader’s judgment and never fail the scan.

Siren uses the TypeScript compiler to follow references across files. It can tell an array’s `map` from an unrelated method with the same name. The [rule catalog](src/rules.json) covers 103 conventions, including optional framework checks, scope notes and manual review guidance.

Open [the TypeScript rule guide](docs/index.html) in a browser to compare at least three examples per rule. Scroll through the snippets and diagnostics, or search for a specific case such as `flat map`. Each example has a direct link. The guide works offline and includes the syntax check (00) alongside the 103 conventions.

## Two rules in one function

The harbor board needs the names of the ports that are open. Save this first example as `HarborBoard.ts`.

**Before**

```ts
interface Harbor {
    name: string
    isOpen: boolean
}

export function openHarborNames(harbors: Harbor[]) {
    return harbors.filter(harbor => harbor.isOpen).map(harbor => harbor.name);
}
```

**After**

```ts
interface Harbor {
    name: string
    isOpen: boolean
}

export function openHarborNames(harbors: Harbor[]) {

    const openHarbors = harbors.filter(harbor => harbor.isOpen)
    const names = openHarbors.map(harbor => harbor.name)

    return names

}
```

**Rule 25** asks you to name the array result before returning it. Splitting the chain gives you two useful places to pause in a debugger. Inspect `openHarbors` to check the filter, then `names` to check the projection.

**Rule 87** flags the optional semicolon. A semicolon that prevents the next line from continuing the previous expression stays in place.

Here’s the output for the original file. The revised function passes.

![Terminal output showing Rules 25 and 87 in HarborBoard.ts](Assets/Terminal.png)

## Install the command

Use Node.js 22.12 or later. Install the [1.0.1 release](https://github.com/SakoHovaguimian/Siren-TypeScript/releases/tag/1.0.1) as a development dependency from GitHub.

```sh
npm install --save-dev https://github.com/SakoHovaguimian/Siren-TypeScript/releases/download/1.0.1/siren-ts-1.0.1.tgz
npx siren-ts --version
npx siren-ts
```

Keep `package-lock.json` with your project. A teammate or CI runner can use `npm ci` to install the same archive and verify its integrity.

### Pin the command to a project

Add a script to `package.json`. npm puts the project’s installed tools on the command path.

```json
{
    "scripts": {
        "lint": "siren-ts"
    }
}
```

Run `npm run lint` locally and in CI. Pass options after `--`, for example `npm run lint -- --rule 25,87`. Run your usual type check separately. Siren uses type information for lint decisions and reports syntax errors.

## Everyday commands

| Command | Result |
|---|---|
| `npx siren-ts` | Scan the project and group review notes by rule |
| `npx siren-ts --reviews` | Show each review with its location and suggestion |
| `npx siren-ts --rule 25,87` | Focus on array results and semicolons |
| `npx siren-ts --file src/HarborBoard.ts` | Show findings for a file or directory |
| `npx siren-ts --format summary` | Count violations and reviews by rule |
| `npx siren-ts --format diagnostics` | Print plain file, line and column diagnostics |
| `npx siren-ts --format json` | Write machine-readable findings to standard output |
| `npx siren-ts --report` | Create an interactive report on disk |
| `npx siren-ts --root ../HarborGuide` | Scan a different project |

File filters keep the full project available for cross-file checks. Repeat `--file` or `--rule` to combine selections. Syntax errors still surface when filtering rules.

Exit code **0** means the scan passed, **1** means violations remain and **2** means the scan could not finish.

### Terminal output for custom checks

Import `printCheck` from `siren-ts/report` to print a TypeScript summary. Pass the project name and an array of findings with `file`, one-based `line` and `column`, and `message`. The package includes TypeScript declarations and exports the `ReportFinding` type. The caller sets the exit code.

### The HTML report

Run `npx siren-ts --report` and open `.build/siren/report/index.html`. Search for a rule, filter by severity and select a row to see the decision and nearby source lines. Switch between code and project files to separate source findings from configuration issues.

![The offline report for HarborBoard.ts, sorted by violations](Assets/Report.png)

The viewer works offline. The same directory contains Markdown, CSV and JSON exports. Keep `.build/` out of version control because the HTML embeds source excerpts. Generate a complete report first, then filter inside it.

## Project settings

Siren reads `tsconfig.json` when present. Without a TypeScript configuration it scans TypeScript and JavaScript under the current directory, including JSX and TSX. Declaration files, dependencies, build output and coverage directories are excluded by default.

An optional `.siren.json` chooses a compiler project, replaces the code input list or disables specific rules. Paths are relative to the project root. This example scans a server and its scripts while leaving generated code alone.

```json
{
    "project": "tsconfig.json",
    "include": ["src", "scripts"],
    "exclude": ["src/generated"],
    "disabledRules": [87]
}
```

### Framework presets

The default scan works without a web framework, database or generated client. Add `presets` to `.siren.json` for the integrations you use.

```json
{
    "presets": ["hono", "prisma", "zod"]
}
```

| Preset | What it adds |
|---|---|
| `hono` | Router spacing, OpenAPI route tags and interface order derived from registered routes |
| `prisma` | Query and filter layout for delegates under `generated/prisma`, plus model order in `prisma/schema.prisma` when present |
| `zod` | Enum definitions, schema dependencies, OpenAPI annotations and field ordering |
| `obelisk` | All three integrations plus Obelisk’s HTTP helpers, service conventions, configuration files and Git migration checks |

For type-aware checks, install your project dependencies and generate your Prisma client before scanning. Siren reads source files without connecting to a database.

### A Prisma example

A query with two simple equality filters fits on one `where` line. Each top-level option still gets a line of its own.

```ts
const harbors = await prisma.harbor.findMany({
    where: { regionId, isOpen: true },
    orderBy: {
        name: 'asc',
    },
})
```

**Rule 35** separates the query options. **Rule 36** expands a complex filter so the comparison is visible.

```ts
const harbors = await prisma.harbor.findMany({
    where: {
        regionId,
        availableBerths: {
            gt: 0,
        },
    },
})
```

## A complete TypeScript example

The board below loads one region and returns a summary for harbors with available berths. Save it as `HarborBoard.ts`. The loader is an input, so the same function can serve a command-line tool or an HTTP handler.

```ts
interface Harbor {
    name: string
    regionId: string
    availableBerths: number
}

interface HarborBoard {
    regionId: string
    names: string[]
    totalBerths: number
}

type LoadHarbors = (regionId: string) => Promise<Harbor[]>

export async function buildHarborBoard(
    regionId: string,
    loadHarbors: LoadHarbors
): Promise<HarborBoard> {

    const harbors = await loadHarbors(regionId)
    const openHarbors = harbors.filter(harbor => harbor.availableBerths > 0)
    const names = openHarbors.map(harbor => harbor.name)
    const totalBerths = openHarbors.reduce((total, harbor) => total + harbor.availableBerths, 0)

    return {
        regionId,
        names,
        totalBerths,
    }

}
```

**Rule 89** puts each input on its own line once the signature wraps. **Rule 96** allows a compact object made entirely of shorthand fields. Here the expanded return makes the board’s three values easy to scan.

## How it works

The [command](bin/siren-ts.mjs) loads [project settings](src/project.mjs) and creates a TypeScript program. The [scanner](src/scan.mjs) collects declarations, calls and assignments before checking relationships across files. The [terminal](src/terminal.mjs) and [offline viewer](src/viewer.html) use the same findings.

To work on Siren itself, clone this repository, run `npm ci` and run `npm run check`. The command checks Siren’s own sources.

[MIT license](LICENSE)
