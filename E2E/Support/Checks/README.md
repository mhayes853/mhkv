# Checks of the TypeScript bindings

What every TypeScript binding does alike, along with the packages built on them. The apps in
[`ReactNative`](../../ReactNative) and [`Browser`](../../Browser) run these, and add their own.

An app links this directory as a package, and has what it imports. It resolves the imports of linked
packages from its own `node_modules`, as each app's bundler configuration says.
