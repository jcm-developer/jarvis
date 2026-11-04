// Docblock rules from docs/code-style.md for eslint.config.js (flat config).
// Install: npm i -D eslint-plugin-jsdoc   (pnpm add -D / yarn add -D)
// TypeScript projects: use jsdoc.configs['flat/recommended-typescript'] instead, which forbids
// {type} in tags because the signature already declares it.
import jsdoc from 'eslint-plugin-jsdoc';

export default [
  jsdoc.configs['flat/recommended'],
  {
    settings: {
      jsdoc: { tagNamePreference: { returns: 'return' } },
    },
    rules: {
      'jsdoc/require-jsdoc': [
        'warn',
        {
          publicOnly: true,
          require: { FunctionDeclaration: true, ArrowFunctionExpression: true, ClassDeclaration: true },
        },
      ],
      'jsdoc/require-param-description': 'warn',
      'jsdoc/require-returns-description': 'warn',
      'jsdoc/tag-lines': ['warn', 'any', { startLines: 1 }],
    },
  },
];
