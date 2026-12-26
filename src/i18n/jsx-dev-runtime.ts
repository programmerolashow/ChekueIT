import * as React from 'react/jsx-dev-runtime';
import { translateProps } from './jsx';

export const Fragment = React.Fragment;
type Dev = (type: unknown, props: Record<string, unknown>, key: unknown, isStatic: boolean, source: unknown, self: unknown) => unknown;
export const jsxDEV: Dev = (type, props, key, isStatic, source, self) =>
  (React as unknown as { jsxDEV: Dev }).jsxDEV(type, translateProps(type, props), key, isStatic, source, self);
