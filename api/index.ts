import { OpenRouter } from '@openrouter/sdk'
import type { FunctionCallOutputItem, InputsUnion1, OutputFunctionCallItem, ResponsesRequestToolFunction } from '@openrouter/sdk/models';
import { $ } from 'bun'
import express from 'express'
import { properties } from 'zod';
import  cors from 'cors'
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
    result =  await $`${{raw:command}}`.quiet().text();
  }catch(e){
    return {
      stdout:"",
      stderror:'error while running the command!'
    }
  }
  return result;
}

interface SerperResponse {
  searchParameters: { q: string };
  organic?: Array<{
    title: string;
    link: string;
    snippet: string;
    date?: string;
    position: number;
  }>;
}

const websearchExecute = async function(searchQuery:string){

  const serperKey = process.env.SERPER_API_KEY;
  if(!serperKey){throw new Error('serper api key was not found')}

  const response = await fetch('https://google.serper.dev/search',{

    method:"POST",
    headers:{
      "X-API-KEY":serperKey,
      "Content-Type":'application/json'
    },
    body:JSON.stringify({
      q:searchQuery
    })
  })

  const rawSerperData = (await response.json()) as SerperResponse;

  // Clean it up before stringifying
  const cleanedResponse = {
    query: rawSerperData.searchParameters.q,
    results: (rawSerperData.organic ?? []).slice(0, 5).map((item) => ({
      title: item.title,
      url: item.link,
      snippet: item.snippet,
      ...(item.date && { date: item.date }),
    })),
  };

  return cleanedResponse;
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
    required:['city']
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
    required:['command']
  }
},{
  type:'function',
  name:'websearch-tool',
  description:'get realtime/current data using web search',
  parameters:{
    properties:{
      query:{type:'string',description:'question to do websearch'}
    },
    required:['query']
  },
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
const instructions = 'You are a helpful coding assistant,your name is rvsr ai'




app.post('/',async (req:any,res:any)=>{

res.setHeader('Content-Type', 'text/plain; charset=utf-8');
res.setHeader('Transfer-Encoding', 'chunked');

const task = req.body.task;

const input:InputsUnion1[] = [{
  role:'user',
  content:task
}]

async function callLLM(input:InputsUnion1[]){
  const stream = await client.responses.send({
    responsesRequest:{
      model:MODEL,
      instructions,
      tools,
      input,
      stream:true
    }
  })
  
  const outputItems = [];
  const toolCalls: OutputFunctionCallItem[] = [];

  for await (const event of stream) {
    // Print text chunks as they arrive
    if (event.type === 'response.output_text.delta') {
      //process.stdout.write(event.delta);
      res.write(event.delta);
    }

    // Collect completed output items (messages, function_calls, reasoning, etc.)
    if (event.type === 'response.output_item.done') {
      outputItems.push(event.item);
      if (event.item.type === 'function_call') {
        toolCalls.push(event.item);
      }
    }
  }

  // If the model requested tools, execute them and recurse for the next streamed turn
  if (toolCalls.length > 0) {
    await handleToolCalls(toolCalls, outputItems, input);
  }
}

async function getToolResponse(toolcall:OutputFunctionCallItem):Promise<FunctionCallOutputItem>{
  if((toolcall.name !== 'wheather_tool' && toolcall.name !== 'bash' && toolcall.name !== 'websearch-tool') ){
    throw new Error('no such tool exist')
  }
  let ToolResponse;
  if(toolcall.name==='wheather_tool'){
    const search_terms = JSON.parse(toolcall.arguments).city;
    ToolResponse = await wheatherExecute(search_terms);
  }else if(toolcall.name==='websearch-tool'){
    const search_terms = JSON.parse(toolcall.arguments).query;
    ToolResponse = await websearchExecute(search_terms);
  }
  else{
    const search_terms = JSON.parse(toolcall.arguments).command;
    ToolResponse = await bashExecute(search_terms);
  }

  return {
    type:'function_call_output',
    callId:toolcall.callId,
    output:JSON.stringify(ToolResponse)
  };
}

async function handleToolCalls(
  toolCalls: OutputFunctionCallItem[],
  outputItems:any, // Replace with your SDK's exact output item union type
  input: InputsUnion1[]
) {
  // 1. Append every output item from the completed stream (reasoning, messages, function_calls)
  input.push(...outputItems.map(convertOutputItemToInput));

  // 2. Run each function_call locally and append its function_call_output
  // Using Promise.all runs multiple tool calls in parallel if the model requested more than one
  const toolOutputs = await Promise.all(
    toolCalls.map((call) => getToolResponse(call))
  );
  input.push(...toolOutputs);

  // 3. Send the follow-up streaming request with the updated `input` array
  return await callLLM(input); 
}
try{
  await callLLM(input);
}catch(e:any){
  console.log("error: in callLLM",e.message);
  res.write('error in getting response');
}finally{
  res.end();
}
})

app.get("/", (req:any, res:any) => {
  res.sendFile(path.join(process.cwd(), "media","index.html"));
});


const PORT = process.env.PORT || 3000;
app.listen(PORT,()=>{console.log(`listening on port ${PORT}`)});