import eslintConfigXoReact from 'eslint-config-xo-react';

/**
@type {import('xo').FlatXoConfig}
*/
const xoConfig = [
	{
		ignores: ['dist-test/**'],
	},
	{
		prettier: true,
	},
	...eslintConfigXoReact({prettier: true}),
	{
		rules: {
			'react/prop-types': 'off',
		},
	},
];

export default xoConfig;
