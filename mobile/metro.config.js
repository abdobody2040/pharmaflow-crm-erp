const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
// The note check is one file for the website, the server and the phone.
config.watchFolders = [path.resolve(__dirname, "../shared")];
// Files outside this folder still use the app's own packages.
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];

module.exports = config;
