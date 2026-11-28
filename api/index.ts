import type { InputsUnion, InputsUnion1 } from '@openrouter/agent';
import { OpenRouter } from '@openrouter/sdk'
import type { FunctionCallOutputItem, OutputFunctionCallItem, ResponsesRequestToolFunction } from '@openrouter/sdk/models';
import { $ } from 'bun'
import express from 'express'
import cors from 'cors'
import path from 'path'

const app = express();
app.use(express.json());
app.use(cors());

const wheatherExecute = function(city:string){
  return 89;
}
const bashExecute= async function(command:string){
  let result;
  try{
    result =  await $`${{raw:command}}`
  }catch(e){
    return {
      stdout:"",
      stderror:'error while running the command!'
    }
  }
  return result;
}

const tools:ResponsesRequestToolFunction[] = [{
  type:'function',
  name:'wheather_tool',
  description:'calculate wheather given a city',
  parameters:{
    properties:{
      city:{
        type:'string',
        items:{type:'string'},
        description:"give city name to get wheather info",
      },
    },
    required:['search_terms']
  }
}
,{
  type:'function',
  name:'bash',
  description:'runs the provided command',
  parameters:{
    properties:{
      command:{
        type:'string',
        items:{type:'string'},
        description:"give command to execute",
      },
    },
    required:['search_terms']
  }
}
]

function convertOutputItemToInput(item:any){
  if(isOutputMessageItem(item)){
    const content = item.content.filter(isKnownContent);
    if(!(content.length==item.content.length)){
      throw new Error('content type invalid')
    }
    return {...item,content}
  }

  if(isFunctionCallOrReasoning(item)){
    return item;
  }

  throw new Error('unexpected output item type',item.type);
}
function isOutputMessageItem(item:any){
  return item.type==='message';
}
function isFunctionCallOrReasoning(item:any){
  return item.type ==='function_call' || item.type ==='reasoning';
}
function isKnownContent(content:any){
  return content.type==='output_text' || content.type==='refusal';
}
const client = new OpenRouter({apiKey:process.env.OPENROUTER_API_KEY});

const MODEL = 'openrouter/free';
const instructions = 'You are a helpful coding assistant'

async function callLLM(input:InputsUnion1[]){
  const result = await client.responses.send({
    responsesRequest:{
      model:MODEL,
      instructions,
      tools,
      input,
      stream:false
    }
  })
  if(!('output' in result)){
    throw new Error('non streaming output expected')
  }

  if(result.status!=='completed'){
    throw new Error(result.error?.message??` responsed as ${result.status}`);
  }

  input.push(...result.output.map(convertOutputItemToInput));

  return result;
}

async function getToolResponse(toolcall:OutputFunctionCallItem):Promise<FunctionCallOutputItem>{
  if((toolcall.name !== 'wheather_tool' && toolcall.name !== 'bash') ){
    throw new Error('no such tool exist')
  }
  let ToolResponse;
  if(toolcall.name==='wheather_tool'){
    const search_terms = JSON.parse(toolcall.arguments).city;
    ToolResponse = await wheatherExecute(search_terms);
  }else{
    const search_terms = JSON.parse(toolcall.arguments).command;
    ToolResponse = await bashExecute(search_terms);
  }

  return {
    type:'function_call_output',
    callId:toolcall.callId,
    output:JSON.stringify(ToolResponse)
  };
}



app.post('/',async (req,res)=>{

  const task = req.body.task;

  const input:InputsUnion1[] = [{
    role:'user',
    content:task
  }]

  let iterationsDone = 0;
  const totalIterations = 10;//8 lga skta hai 9 wala 0 toolcall hona chahiye
  let finalText:string|undefined;
  
  while(iterationsDone<totalIterations){
    iterationsDone++;
    const response1 = (await callLLM(input));
    const toolcalls = response1.output.filter(res=>res.type=='function_call');
  
    if(toolcalls.length===0){
      finalText = [...response1.output].reverse().find(item=>item.type==='message')?.content.find(c=>c.type==='output_text')?.text??'';
      break;
    }
  
    for(const toolcall of toolcalls){
      input.push(await getToolResponse(toolcall));
    }
  }

  
if(finalText===undefined){
  return res.status(409).json({message:'maximum toolcalls reached'})
}

  return res.json({message:finalText});
})

app.get("/", (req:any, res:any) => {
  res.sendFile(path.join(process.cwd(), "media","index.html"));
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});

// const PORT = process.env.PORT;
// app.listen(PORT,()=>{console.log(`listening on PORT : ${PORT}`)});