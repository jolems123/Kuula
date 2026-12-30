// The loan rules (phone, PIN, NIN, purposes, form checks) and the translations are shared
// with the web app in ../src, so both apps always follow the same rules.
const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, "../src")];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];
config.resolver.disableHierarchicalLookup = false;
module.exports = config;
