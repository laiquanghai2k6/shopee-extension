const SwaggerParser = require('@apidevtools/swagger-parser');
const { resolve } = require('node:path');
SwaggerParser.validate(resolve(__dirname, '../../docs/openapi.yaml'))
  .then(() => console.log('OpenAPI specification is valid'))
  .catch(error => { console.error(error.message); process.exitCode = 1; });
