import path from 'node:path';
import {pathToFileURL} from 'node:url';
const root=process.cwd();
const skill='C:/Users/ADMIN/.codex/plugins/cache/openai-primary-runtime/presentations/26.1221.11919/skills/presentations';
const {finalizePresentation}=await import(pathToFileURL(path.join(skill,'container_tools/artifact_tool_utils.mjs')).href);
const result=await finalizePresentation({
 workspaceDir:root,
 candidatePath:path.join(root,'.presentation-build/candidate.pptx'),
 finalPath:path.join(root,'output/slides/Shopee-Review-Analyzer-Tuan-15.pptx'),
 pythonExecutable:'C:/Users/ADMIN/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe',
 integrityValidatorPath:path.join(skill,'container_tools/inspect_presentation_package_integrity.py'),
 layoutValidatorPath:path.join(skill,'container_tools/inspect_presentation_layout_geometry.py'),
 layoutArgs:['--expected-slide-size-emu','12192000,6858000','--validate-bullet-geometry'],
 explicitTotalSlideCount:12,requiredNativeTableOwnerSlides:[],requiredNativeChartOwnerSlides:[],
 fontPolicy:{basis:'design',families:['Arial']},verifyArtifactToolImport:true,
 receiptPath:path.join(root,'.presentation-build/validation.json')
});
console.log(JSON.stringify(result));
