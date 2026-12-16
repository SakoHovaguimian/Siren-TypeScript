import type { ReportFinding } from './report-finding.mjs'

export type { ReportFinding }
export type ReportLevel = 'info' | 'success' | 'review' | 'error'

export function color(stream: { isTTY?: boolean }, value: string, rgb: string, bold?: boolean, background?: string): string
export function heading(stream: { isTTY?: boolean }, level: ReportLevel, label: string, title: string): string
export function count(total: number, name: string): string
export function printFindings(findings: readonly ReportFinding[], level: ReportLevel, label: string, title: string): void
export function printCheck(project: string, findings: readonly ReportFinding[]): void
