import * as React from 'react/jsx-runtime';
import { translateProps } from './jsx';

export const Fragment = React.Fragment;
type Make = (type: never, props: Record<string, unknown>, key?: string) => unknown;
export const jsx: Make = (type, props, key) => React.jsx(type, translateProps(type, props) as never, key);
export const jsxs: Make = (type, props, key) => React.jsxs(type, translateProps(type, props) as never, key);
