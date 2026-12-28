import { expect, test } from 'vitest'
import { pipeFor, windowsLauncher } from '../../src/main/connect/windows-browsers'

test('each library folder has its own pipe, however its path is spelled', () => {
  expect(pipeFor('C:\\Users\\Ilse\\Crumbs')).toBe(pipeFor('c:\\users\\ilse\\crumbs'))
  expect(pipeFor('C:\\Users\\Ilse\\Crumbs')).not.toBe(pipeFor('C:\\Users\\Maren\\Crumbs'))
  expect(pipeFor('C:\\Users\\Ilse\\Crumbs')).toMatch(/^\\\\\.\\pipe\\crumbs-[0-9a-f]{32}$/)
})

test('a launcher starts Crumbs from a folder with spaces and percent signs', () => {
  const lines = windowsLauncher('C:\\100% Mine\\Crumbs.exe', 'host.cjs', '1.2.3').split('\r\n')
  expect(lines[0]).toBe('@echo off')
  expect(lines).toContain('"C:\\100%% Mine\\Crumbs.exe" "%~dp0host.cjs" %*')
  expect(lines).toContain('set "CRUMBS_VERSION=1.2.3"')
})
