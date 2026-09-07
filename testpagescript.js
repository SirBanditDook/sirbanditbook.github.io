const text = document.getElementById("age");
const resultText = document.getElementById("resultElement");
let age;

function checkAge(){
    age = text.value;
    age = parseInt(age);
    switch(true){
        case age >= 100:
            resultText.innerHTML = "You're too old for this website!";
            break;
        case age < 18:
            resultText.innerHTML = "You're too young for this website!";
            break;
        default:
            resultText.innerHTML = "You're old enough to use this website!";
            break;
    }
}

text.addEventListener("keypress", (event) => {
    if(event.key === "Enter"){
        checkAge();
    }
});