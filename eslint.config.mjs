import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config({
    files: ['src/**/*.ts', '__tests__/**/*.ts', 'scripts/**/*.ts', '*.config.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
})
