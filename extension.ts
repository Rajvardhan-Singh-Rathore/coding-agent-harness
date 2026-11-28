import * from as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext){
    const provider = {
        resolveWebviewView(webviewView: vscode.WebviewView){
            webviewView.webview.options = {
                enableScripts: true
            };

            webviewView.webview.html = `
            <iframe
                src="${webviewView.webview.asWebviewUri(
                    vscode.Uri.joinPath(context.extensionUri,'media','index.html')
                )}"
                style = "width:100%;height:100%;border:0"
            ></iframe>
            `;
        }
    };

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('mySidebar',provider)
    );
}