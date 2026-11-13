import ts from 'typescript';
import type { Plugin } from 'vite';

// Nest's DI and ValidationPipe require decorator metadata, including in tests.
export function nestTypescript(): Plugin {
  return {
    name: 'nest-typescript-metadata',
    enforce: 'pre',
    transform(source, id) {
      if (!id.endsWith('.ts') || id.includes('/node_modules/')) return;
      const output = ts.transpileModule(source, {
        fileName: id,
        compilerOptions: {
          target: ts.ScriptTarget.ES2023,
          module: ts.ModuleKind.ESNext,
          experimentalDecorators: true,
          emitDecoratorMetadata: true,
          esModuleInterop: true,
          sourceMap: true,
        },
      });
      return { code: output.outputText, map: output.sourceMapText ?? null };
    },
  };
}
