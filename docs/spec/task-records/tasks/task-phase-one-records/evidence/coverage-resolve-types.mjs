import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, ctx, next) {
    try {
      return next(specifier, ctx);
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.startsWith('.') || !specifier.endsWith('.js')) {
        throw error;
      }
      return next(specifier.slice(0, -3) + '.ts', ctx);
    }
  }
});
